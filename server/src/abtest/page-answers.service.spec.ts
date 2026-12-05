import { expect, it, vi } from 'vitest';
import { PageAnswersService } from './page-answers.service.js';

function setup(mode: 'auto' | 'off' | 'required' = 'auto', agentRoutes = true) {
  const json = vi.fn();
  const pages = new PageAnswersService({ enabled: true, agentRoutes, mode, json });
  return { json, pages };
}

it('keeps the boolean caller and shares its verified judgment with receipt callers', async () => {
  const { pages, json } = setup();
  json.mockResolvedValue({ answered: true, quote: 'gently launder' });
  const [answered, record] = await Promise.all([
    pages.answer('Top', 'Please gently launder.', 'care'),
    pages.judgment('Top', 'Please gently launder.', 'care'),
  ]);
  expect(answered).toBe(true);
  expect(record).toEqual({ answered: true, by: 'codex_astra', engine: 'astra', quote: 'gently launder' });
  expect(json).toHaveBeenCalledTimes(1);
});

it('counts one schema-bound Astra judgment per experiment, including concurrent identical pages', async () => {
  const { pages, json } = setup('required');
  json.mockResolvedValue({ answered: true, quote: 'Machine wash cold' });
  const judge = (id: string) => pages.judgment('Top', 'Machine wash cold.', 'care', id);
  const receipt = { answered: true, by: 'codex_astra', engine: 'astra', quote: 'Machine wash cold' };
  expect(await Promise.all([judge('a'), judge('a'), judge('b')])).toEqual([receipt, receipt, receipt]);
  expect(await judge('a')).toEqual(receipt);
  expect(json).toHaveBeenCalledTimes(2);
  const options = json.mock.calls[0][2];
  expect(options).toMatchObject({ route: 'codex', schema: { required: ['answered', 'quote'], additionalProperties: false } });
  expect(options.validate({ answered: true, quote: 'invented' })).toBe(false);
  expect(options.validate({ answered: true, quote: '' })).toBe(false);
  expect(options.validate({ answered: false, quote: 'inconsistent' })).toBe(false);
  expect(pages.totals('a')).toEqual({ astra: 1, generic: 0, keyword: 0, failed: 0 });
  expect(pages.judging('a')).toEqual({ astra: 1, keywords: 0, failures: 0 });
  expect(pages.totals('b')).toEqual(pages.totals('a'));
});

it('sanitizes required failures and evicts failed judgments without ever returning a keyword result', async () => {
  const { pages, json } = setup('required');
  json.mockRejectedValueOnce(Object.assign(new Error('private provider input'), { code: 'rate_limited' }))
    .mockResolvedValueOnce({ answered: true, quote: 'made-up text' })
    .mockResolvedValueOnce({ answered: false, quote: null });
  const judge = () => pages.judgment('Top', 'Machine wash cold.', 'care', 'a');
  for (const result of await Promise.allSettled([judge(), judge()])) {
    expect(result).toMatchObject({ status: 'rejected', reason: { response: { status: 'model_failed',
      stage: 'page_judgment', errorClass: 'rate_limit', message: 'Page judgment failed' } } });
  }
  await expect(judge()).rejects.toMatchObject({ response: { errorClass: 'invalid_response' } });
  expect(await judge()).toEqual({ answered: false, by: 'codex_astra', engine: 'astra', quote: null });
  expect(pages.totals('a')).toEqual({ astra: 1, generic: 0, failed: 2, keyword: 0 });
});

it('records auto fallback, preserves a supported no, and bypasses available engines when off', async () => {
  const { pages, json } = setup();
  json.mockRejectedValueOnce(new Error('unavailable')).mockResolvedValueOnce({ answered: false, quote: null });
  const keyword = { answered: true, by: 'keywords', engine: 'keyword', quote: 'Machine wash' };
  expect(await pages.judgment('Top', 'Machine wash cold.', 'care', 'a')).toEqual(keyword);
  expect(await pages.judgment('Shirt', 'Machine wash cold.', 'care', 'a'))
    .toEqual({ answered: false, by: 'codex_astra', engine: 'astra', quote: null });
  expect(pages.judging('a')).toEqual({ astra: 1, keywords: 1, failures: 1 });
  const off = setup('off');
  expect(await off.pages.judgment('Top', 'Machine wash cold.', 'care', 'a')).toEqual(keyword);
  expect(off.pages.totals('a')).toEqual({ astra: 0, generic: 0, failed: 0, keyword: 1 });
  expect(off.json).not.toHaveBeenCalled();
});

it('keeps a missing hosted route distinguishable from a successful generic engine', async () => {
  const { pages, json } = setup('required', false);
  await expect(pages.judgment('Top', 'Machine wash cold.', 'care', 'a'))
    .rejects.toMatchObject({ response: { status: 'model_failed', errorClass: 'unavailable' } });
  expect(json).not.toHaveBeenCalled();
  expect(pages.totals('a')).toEqual({ astra: 0, generic: 0, failed: 1, keyword: 0 });
});

it('releases the failed trial without a statistical decision or publication and starts its overlapping successor', async () => {
  const { EventEmitter2 } = await import('@nestjs/event-emitter');
  const { EventBusService } = await import('../common/event-bus.service.js');
  const { fixtures } = await import('../contracts/fixture-data.js');
  const { FakeAnalyticsApi, FakeStoreApi } = await import('../contracts/fakes.js');
  const { AbtestService } = await import('./abtest.service.js');
  const { EvaluationService } = await import('./evaluation.service.js');
  const bus = new EventBusService(new EventEmitter2());
  const analytics = new FakeAnalyticsApi();
  const decide = vi.spyOn(analytics, 'decide');
  const { pages, json } = setup('required');
  const experiments = new AbtestService(new FakeStoreApi(), new EvaluationService(analytics, bus),
    { list: () => [], append: () => ({ accepted: [], rejected: [] }) }, bus, 'judging');
  const first = experiments.create(fixtures.proposal.proposal);
  const next = experiments.create({ ...fixtures.proposal.proposal, id: 'overlap' });
  expect(experiments.get(next.id).status).toBe('queued');
  json.mockRejectedValue(new Error('private model input'));
  await expect(pages.judgment('Top', '', 'care', experiments.judgingFor(first.id))).rejects.toThrow();
  expect(pages.experiment(experiments.get(first.id))).toMatchObject({ status: 'model_failed', decision: null,
    judging: { astra: 0, keywords: 0, failures: 1 }, modelFailure: { errorClass: 'provider_error' } });
  expect(experiments.get(next.id).status).toBe('running');
  expect(experiments.assign({ buyerId: 'new', productId: 'thermal_top' })?.experimentId).toBe(next.id);
  experiments.onEvents({ count: 1, experimentIds: [first.id] });
  expect(decide).not.toHaveBeenCalled();
});

it('checks a set-contents quote against the actual contents before accepting a hosted affirmative', async () => {
  const { pages, json } = setup('required');
  const contents = [{ name: 'Knit Beanie', quantity: 1 }, { name: 'Gloves', quantity: 2 }];
  const need = { kind: 'set_contents' as const, item: 'Knit Beanie', contents };
  const title = 'Winter Set — 1 × Knit Beanie + 2 × Gloves';
  json.mockResolvedValue({ answered: true, quote: '1 × Knit Beanie' });
  await expect(pages.judgment(title, '', need, 'set')).resolves.toMatchObject({ by: 'codex_astra', quote: '1 × Knit Beanie' });
  // The same incomplete quote cannot prove a jacket is absent, even though the full page does.
  await expect(pages.judgment(title, '', { ...need, item: 'Jacket' }, 'set')).rejects.toMatchObject({ errorClass: 'invalid_response' });
  await expect(pages.judgment(title, 'Knit Beanie sold separately.', need, 'set')).rejects.toMatchObject({ errorClass: 'invalid_response' });
  expect(pages.judging('set')).toEqual({ astra: 1, keywords: 0, failures: 2 });
});
