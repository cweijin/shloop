import { expect, it, vi } from 'vitest';
import { LlmService } from '../common/llm.service.js';
import { PageAnswersService, type JudgingTrial } from './page-answers.service.js';

function setup(mode = 'auto', agentRoutes = true) {
  const json = vi.fn();
  const pages = new PageAnswersService({ enabled: agentRoutes, agentRoutes, mode, json } as unknown as LlmService);
  return { json, pages };
}
const trial = (id: string): JudgingTrial => ({ id, judging: { astra: 0, keywords: 0, failures: 0 }, stop: vi.fn() });

it('counts each hosted page and need once per experiment, including concurrent reads', async () => {
  const { pages, json } = setup('required');
  const a = trial('x'), b = trial('y');
  json.mockResolvedValue({ answered: true, quote: 'gently launder' });
  const run = (scope: JudgingTrial) => pages.answer('Top', 'Please gently launder.', 'care', scope);
  expect(await Promise.all([run(a), run(a), run(b)])).toEqual(Array(3).fill({ answered: true, by: 'codex_astra', quote: 'gently launder' }));
  expect(json).toHaveBeenCalledTimes(2);
  expect(a.judging).toEqual({ astra: 1, keywords: 0, failures: 0 });
  expect(b.judging).toEqual(a.judging);
  const options = json.mock.calls[0][2];
  expect(options.route).toBe('codex');
  expect(options.validate({ answered: true, quote: 'fabricated' })).toBe(false);
  expect(options.validate({ answered: true, quote: '' })).toBe(false);
});

it('records required errors using only a safe class and never accepts an unsupported quote', async () => {
  const { pages, json } = setup('required');
  const a = trial('x');
  json.mockRejectedValueOnce(new Error('private mock information')).mockResolvedValueOnce({ answered: true, quote: 'fabricated' });
  await expect(pages.answer('Top', 'Machine wash cold.', 'care', a)).rejects.toMatchObject({
    response: { status: 'model_failed', errorClass: 'provider_error' } });
  await expect(pages.answer('Top', 'Machine wash cold.', 'care', a)).rejects.toMatchObject({
    response: { status: 'model_failed', errorClass: 'invalid_response' } });
  expect(a.stop).toHaveBeenCalledWith('invalid_response');
  expect(a.judging).toEqual({ astra: 0, keywords: 0, failures: 2 });
});

it('records automatic fallback, keeps a hosted no, and skips available engines in off mode', async () => {
  const { pages, json } = setup();
  const a = trial('x');
  json.mockRejectedValueOnce(new Error('unavailable')).mockResolvedValueOnce({ answered: false, quote: null });
  expect(await pages.answer('Top', 'Machine wash cold.', 'care', a)).toEqual({ by: 'keywords', answered: true, quote: 'Machine wash' });
  expect(await pages.answer('Name', 'Machine wash cold.', 'care', a)).toEqual({ by: 'codex_astra', answered: false, quote: null });
  expect(a.judging).toEqual({ astra: 1, keywords: 1, failures: 1 });
  const offline = setup('off');
  expect(await offline.pages.answer('Name', '', 'care')).toEqual({ by: 'keywords', answered: false, quote: null });
  expect(offline.json).not.toHaveBeenCalled();
});

it('releases a failed trial without a statistical decision or publication and allows an overlapping trial to start', async () => {
  const { EventEmitter2 } = await import('@nestjs/event-emitter');
  const { EventBusService } = await import('../common/event-bus.service.js');
  const { fixtures } = await import('../contracts/fixture-data.js');
  const { FakeAnalyticsApi, FakeStoreApi } = await import('../contracts/fakes.js');
  const { AbtestService } = await import('./abtest.service.js');
  const { EvaluationService } = await import('./evaluation.service.js');
  const bus = new EventBusService(new EventEmitter2());
  const analytics = new FakeAnalyticsApi();
  const decide = vi.spyOn(analytics, 'decide');
  const experiments = new AbtestService(new FakeStoreApi(), new EvaluationService(analytics, bus),
    { list: () => [], append: () => ({ accepted: [], rejected: [] }) }, bus, 'judging');
  const first = experiments.create(fixtures.proposal.proposal);
  const next = experiments.create({ ...fixtures.proposal.proposal, id: 'overlap' });
  expect(experiments.get(next.id).status).toBe('queued');
  const { pages, json } = setup('required');
  json.mockRejectedValue(new Error('private model input'));
  await expect(pages.answer('Top', '', 'care', experiments.judgingFor(first.id))).rejects.toThrow();
  expect(experiments.get(first.id)).toMatchObject({ status: 'model_failed', decision: null,
    judging: { astra: 0, keywords: 0, failures: 1 }, modelFailure: { errorClass: 'provider_error' } });
  expect(experiments.get(next.id).status).toBe('running');
  expect(experiments.assign({ buyerId: 'new', productId: 'thermal_top' })?.experimentId).toBe(next.id);
  experiments.onEvents({ count: 1, experimentIds: [first.id] });
  expect(decide).not.toHaveBeenCalled();
});
