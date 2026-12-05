import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { LlmService } from '../common/llm.service.js';
import { PageAnswersService } from './page-answers.service.js';

function setup(mode: 'auto' | 'off' | 'required' = 'auto', agentRoutes = true) {
  const json = vi.fn();
  const pages = new PageAnswersService({ enabled: true, agentRoutes, mode, json });
  return { json, pages };
}

afterEach(() => vi.unstubAllEnvs());

it('rejects an invalid page effort when creating the service', () => {
  vi.stubEnv('SHLOOP_ASTRA_JUDGE_EFFORT', 'fast');
  expect(() => setup()).toThrow('SHLOOP_ASTRA_JUDGE_EFFORT');
});

it('executes a low-effort page judgment on the configured model and keeps the planning default', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'shloop-effort-'));
  try {
    const log = join(dir, 'observed-args');
    const fake = `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
const model = args[args.indexOf('--model') + 1];
const efforts = args.filter(arg => arg.startsWith('model_reasoning_effort='));
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({model, efforts}) + '\\n');
fs.writeFileSync(args[args.indexOf('--output-last-message') + 1], JSON.stringify({answered:false, quote:null}));
`;
    await writeFile(join(dir, 'codex'), fake, { mode: 0o700 });
    vi.stubEnv('PATH', [dir, dirname(process.execPath)].join(delimiter));
    vi.stubEnv('SHLOOP_MODEL_MODE', 'required');
    vi.stubEnv('OPENAI_API_KEY', 'unit-test');
    vi.stubEnv('SHLOOP_ASTRA_MODEL', 'fixture-astra');
    vi.stubEnv('SHLOOP_ASTRA_EFFORT', 'high');
    vi.stubEnv('SHLOOP_ASTRA_JUDGE_EFFORT', 'low');
    const model = new LlmService();
    const pages = new PageAnswersService(model);
    await expect(pages.judgment('Top', '', 'care')).resolves.toMatchObject({ by: 'codex_astra', answered: false });
    await model.json('Plan', '{}', { route: 'codex', schema: { type: 'object' } });
    expect((await readFile(log, 'utf8')).trim().split('\n').map(line => JSON.parse(line))).toEqual([
      { model: 'fixture-astra', efforts: ['model_reasoning_effort="low"'] },
      { model: 'fixture-astra', efforts: ['model_reasoning_effort="high"'] },
    ]);
    expect(model.counters().astra).toMatchObject({ model: 'fixture-astra', successes: 2 });
  } finally { await rm(dir, { recursive: true, force: true }); }
});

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
  vi.stubEnv('SHLOOP_ASTRA_JUDGE_EFFORT', undefined);
  const { pages, json } = setup('required');
  json.mockResolvedValue({ answered: true, quote: 'Machine wash cold' });
  const judge = (id: string) => pages.judgment('Top', 'Machine wash cold.', 'care', id);
  const receipt = { answered: true, by: 'codex_astra', engine: 'astra', quote: 'Machine wash cold' };
  expect(await Promise.all([judge('a'), judge('a'), judge('b')])).toEqual([receipt, receipt, receipt]);
  expect(await judge('a')).toEqual(receipt);
  expect(json).toHaveBeenCalledTimes(2);
  const options = json.mock.calls[0][2];
  expect(options).not.toHaveProperty('effort');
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
    .mockResolvedValueOnce({ source: 'unverified' })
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
