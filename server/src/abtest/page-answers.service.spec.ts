import { expect, it, vi } from 'vitest';
import { LlmService } from '../common/llm.service.js';
import { PageAnswersService } from './page-answers.service.js';

function setup(enabled = true) {
  const json = vi.fn();
  const pages = new PageAnswersService({ enabled, json } as unknown as LlmService);
  return { json, pages };
}
it('shares concurrent judgments by visible text and need and requires a verbatim quote', async () => {
  const { pages, json } = setup();
  json.mockResolvedValueOnce({ answered: true, quote: 'gently launder' }).mockResolvedValueOnce({ answered: true, quote: 'invented' });
  expect(await Promise.all([1, 2].map(() => pages.answer('Top', 'Please gently launder.', 'care')))).toEqual([true, true]);
  expect(json).toHaveBeenCalledTimes(1);
  expect(await pages.answer('Top', 'Machine wash cold', 'care')).toBe(false);
});
it('falls back on model failure or a disabled model and respects an explicit no', async () => {
  const { pages, json } = setup();
  json.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ answered: false });
  expect(await pages.answer('Top', 'Machine wash cold.', 'care')).toBe(true);
  expect(await pages.answer('Name', 'Machine wash cold.', 'care')).toBe(false);
  const offline = setup(false);
  expect(await offline.pages.answer('Name', '', 'care')).toBe(false);
  expect(offline.json).not.toHaveBeenCalled();
});

it('attributes one schema-bound Astra judgment per experiment, including concurrent identical pages', async () => {
  const json = vi.fn().mockResolvedValue({ answered: true, quote: 'Machine wash cold' });
  const pages = new PageAnswersService({ enabled: true, agentRoutes: true, mode: 'required', json });
  const judge = (id: string) => pages.judgment('Top', 'Machine wash cold.', 'care', id);
  const receipt = { answered: true, engine: 'astra', quote: 'Machine wash cold' };
  expect(await Promise.all([judge('exp_a'), judge('exp_a'), judge('exp_b')])).toEqual([receipt, receipt, receipt]);
  expect(await judge('exp_a')).toEqual(receipt);
  expect(json).toHaveBeenCalledTimes(2);
  expect(json.mock.calls[0][2]).toMatchObject({ route: 'codex', schema: { required: ['answered', 'quote'], additionalProperties: false } });
  expect(pages.totals('exp_a')).toEqual({ astra: 1, generic: 0, keyword: 0, failed: 0 });
  expect(pages.totals('exp_b')).toEqual(pages.totals('exp_a'));
});

it('sanitizes required failures, refuses unsupported evidence and allows a later retry', async () => {
  const json = vi.fn()
    .mockRejectedValueOnce(new Error('provider copied private input'))
    .mockResolvedValueOnce({ answered: true, quote: 'made-up text' })
    .mockResolvedValueOnce({ answered: false, quote: null });
  const pages = new PageAnswersService({ enabled: true, agentRoutes: true, mode: 'required', json });
  const judge = () => pages.judgment('Top', 'Machine wash cold.', 'care', 'exp_a');
  const first = await Promise.allSettled([judge(), judge()]);
  for (const response of first) {
    expect(response.status).toBe('rejected');
    if (response.status === 'rejected') expect(response.reason.message).toBe('Page judgment failed');
  }
  await expect(judge()).rejects.toThrow('Page judgment failed');
  expect(await judge()).toEqual({ answered: false, engine: 'astra' });
  expect(pages.totals('exp_a')).toEqual({ astra: 1, generic: 0, failed: 2, keyword: 0 });
});

it('attributes the keyword answer separately from its failed auto attempt and bypasses the model when off', async () => {
  const json = vi.fn().mockRejectedValue(new Error('unavailable'));
  const auto = new PageAnswersService({ enabled: true, agentRoutes: true, mode: 'auto', json });
  const off = new PageAnswersService({ enabled: true, agentRoutes: true, mode: 'off', json });
  for (const pages of [auto, off]) {
    expect(await pages.judgment('Top', 'Machine wash cold.', 'care', 'exp_a')).toEqual({ answered: true, engine: 'keyword' });
  }
  expect(auto.totals('exp_a')).toEqual({ astra: 0, generic: 0, failed: 1, keyword: 1 });
  expect(off.totals('exp_a')).toEqual({ astra: 0, generic: 0, failed: 0, keyword: 1 });
  expect(json).toHaveBeenCalledTimes(1);
});
