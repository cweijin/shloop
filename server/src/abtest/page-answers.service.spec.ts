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
