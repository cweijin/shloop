import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { runCodexJson } from '../common/codex-harness.js';
import { LlmService } from '../common/llm.service.js';
import { PageAnswersService } from './page-answers.service.js';

vi.mock('../common/codex-harness.js', () => ({ runCodexJson: vi.fn() }));
const codex = vi.mocked(runCodexJson);

beforeEach(() => {
  vi.stubEnv('OPENAI_API_KEY', 'unit-test');
  vi.stubEnv('SHLOOP_MODEL_MODE', 'required');
});
afterEach(() => { codex.mockReset(); vi.unstubAllEnvs(); });

it('shares one hosted repair across shoppers and returns verified page text after two bad quotes', async () => {
  const llm = new LlmService();
  const pages = new PageAnswersService(llm);
  const trial = { id: 'duo', stop: vi.fn() };
  const description = 'Wash both tops in cold water.';
  const judge = () => pages.judgment('Thermal Duo', description, 'care', trial);
  codex.mockResolvedValueOnce({ answered: true, quote: 'Machine wash cold.' })
    .mockResolvedValueOnce({ answered: true, quote: 'Cold wash.' })
    .mockResolvedValueOnce({ source: 'description' });
  const receipts = await Promise.all([judge(), judge()]);
  expect(receipts).toEqual(Array(2).fill({ answered: true, quote: description, engine: 'astra', by: 'codex_astra' }));
  expect(await judge()).toEqual(receipts[0]);
  expect(trial.stop).not.toHaveBeenCalled();
  expect(pages.judging(trial.id)).toEqual({ astra: 1, keywords: 0, failures: 0 });
  expect(llm.counters().astra).toMatchObject({ calls: 3, failures: 2, successes: 1 });
});

it('lets the hosted judge report insufficient set evidence without inventing a quote or stopping the trial', async () => {
  const pages = new PageAnswersService(new LlmService());
  const trial = { id: 'duo', stop: vi.fn() };
  const need = { kind: 'set_contents' as const, item: 'Jacket', contents: [{ name: 'Turtleneck', quantity: 2 }] };
  codex.mockResolvedValueOnce({ answered: true, quote: 'Two warm tops.' })
    .mockRejectedValueOnce(new Error('Codex returned invalid JSON'))
    .mockResolvedValueOnce({ source: 'unanswered' });
  await expect(pages.judgment('Thermal Duo', 'Two warm tops.', need, trial)).resolves.toEqual({
    answered: false, quote: null, engine: 'astra', by: 'codex_astra',
  });
  expect(codex.mock.calls[2][3]).toMatchObject({ properties: { source: { enum: ['unanswered'] } } });
  expect(trial.stop).not.toHaveBeenCalled();
});

it('stops after four unusable hosted responses and counts one failed judgment', async () => {
  const pages = new PageAnswersService(new LlmService());
  const trial = { id: 'duo', stop: vi.fn() };
  codex.mockResolvedValue({ source: 'invented' });
  await expect(pages.judgment('Thermal Duo', '', 'care', trial)).rejects.toMatchObject({ errorClass: 'invalid_response' });
  expect(codex).toHaveBeenCalledTimes(4);
  expect(trial.stop).toHaveBeenCalledExactlyOnceWith('invalid_response', { astra: 0, keywords: 0, failures: 1 });
});
