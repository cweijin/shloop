import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CURRENT_TOPICS, TOPICS } from '../contracts/index.js';
import { codexVersion, runCodexJson } from './codex-harness.js';
import { EngineFailure } from './engine-runner.js';
import { LlmService } from './llm.service.js';

vi.mock('./codex-harness.js', () => ({ runCodexJson: vi.fn(), codexVersion: vi.fn() }));
const codex = vi.mocked(runCodexJson);
const schema = { type: 'object', properties: { index: { type: 'integer' } }, required: ['index'], additionalProperties: false };
const payload = (productId: string | null, catalog = [{ id: 'top', name: 'Crew top', sku: 'W01' }]) => JSON.stringify({
  earlier: [{ productId: null, text: 'The top' }], latest: { productId, text: 'Is it warm?' }, catalog });
const fetcher = vi.fn<typeof fetch>();
beforeEach(() => {
  vi.stubEnv('SHLOOP_MODEL_MODE', 'auto');
  for (const name of ['SHLOOP_LLM_MODE', 'SHLOOP_ASTRA_TIMEOUT_MS', 'SHLOOP_CODEX_TIMEOUT_MS',
    'SHLOOP_ASTRA_MODEL', 'SHLOOP_ASTRA_EFFORT']) vi.stubEnv(name, undefined);
  for (const name of ['OPENAI_API_KEY', 'OPENAI_BASE_URL', 'LLM_API_KEY', 'LLM_BASE_URL', 'LLM_MODEL']) vi.stubEnv(name, '');
  fetcher.mockReset();
  fetcher.mockRejectedValue(new Error('Unexpected request'));
  codex.mockReset();
  vi.mocked(codexVersion).mockReset().mockResolvedValue('1.2.3');
  vi.stubGlobal('fetch', fetcher);
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

it('sends one Decisions request per uncached input, pins the official endpoint and includes product choices only when needed', async () => {
  vi.stubEnv('OPENAI_API_KEY', 'hosted-unit');
  vi.stubEnv('OPENAI_BASE_URL', 'https://untrusted.invalid/v1');
  vi.stubEnv('LLM_BASE_URL', 'https://legacy.invalid/v1');
  vi.stubEnv('LLM_API_KEY', 'generic-unit');
  const model = new LlmService();
  const choice = { type: 'choice', name: 'topic', choice: 'product_description_misleading', confidence: 0.91 };
  fetcher.mockResolvedValueOnce(Response.json({ answers: [choice] }))
    .mockResolvedValueOnce(Response.json({ answers: [choice, { type: 'choice', name: 'product', choice: false, confidence: 0.8 }] }));
  const a = await model.json('tagging policy', payload('top'), { route: 'decisions' });
  const b = await model.json('tagging policy', payload(null), { route: 'decisions' });
  expect(a).toEqual({ topic: choice.choice, productId: 'top', confidence: 0.91 });
  expect(b).toEqual({ topic: choice.choice, productId: null, confidence: 0.91 });
  expect(fetcher).toHaveBeenCalledTimes(2);
  const requests = fetcher.mock.calls.map(([url, init]) => {
    expect(String(url)).toBe('https://api.openai.com/v1/decisions');
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer hosted-unit');
    return JSON.parse(String(init?.body));
  });
  expect(requests[0].model).toBe('gpt-6-luna');
  expect(requests[0].questions).toHaveLength(1);
  const topics = requests[0].questions[0].choices;
  expect(topics.map((v: { value: string }) => v.value)).toEqual(CURRENT_TOPICS);
  expect(topics.find((v: { value: string }) => v.value === 'none').description).toContain('questions answered by merchant policy');
  expect(topics.find((v: { value: string }) => v.value === 'option_add').description).toContain('existing listing or bundle');
  expect(requests[1].questions).toHaveLength(2);
  expect(requests[1].questions[1].choices.map((v: {value: unknown}) => v.value)).toEqual(['top', false]);
  expect(requests[0].input[0]).toEqual({ role: 'developer', content: 'tagging policy' });
  expect(codex).not.toHaveBeenCalled();
});

it('rejects refusals, unknown choices and catalogs exceeding the Decisions choice budget', async () => {
  vi.stubEnv('OPENAI_API_KEY', 'hosted-unit');
  const model = new LlmService();
  const topic = { type: 'choice', name: 'topic', confidence: 0.7, choice: 'none' };
  for (const answer of [{ type: 'refusal', name: 'product' }, { type: 'choice', name: 'product', choice: 'missing', confidence: 0.9 }]) {
    fetcher.mockImplementation(async () => Response.json({ answers: [topic, answer] }));
    await expect(model.json('tag', payload(null), { route: 'decisions' })).rejects.toMatchObject({ errorClass: 'invalid_response' });
  }
  const catalog = Array.from({ length: 255 }, (_, i) => ({ id: String(i), sku: String(i), name: 'Item ' + i }));
  await expect(model.json('tag', payload(null, catalog), { route: 'decisions' })).rejects.toThrow();
  expect(fetcher).toHaveBeenCalledTimes(4);
  expect(codex).not.toHaveBeenCalled();
});

it('accepts a current selectable-option decision and rejects a retired choice returned by the provider', async () => {
  vi.stubEnv('OPENAI_API_KEY', 'hosted-unit');
  const model = new LlmService();
  const current = new Set<string>(CURRENT_TOPICS);
  const retired = TOPICS.filter(topic => !current.has(topic));
  for (const choice of ['option_add', ...retired]) {
    fetcher.mockImplementation(async () => Response.json({ answers: [{ type: 'choice', name: 'topic', choice, confidence: 0.91 }] }));
    const response = model.json('tagging policy', payload('top'), { route: 'decisions' });
    if (choice === 'option_add') await expect(response).resolves.toMatchObject({ topic: choice, productId: 'top' });
    else await expect(response).rejects.toThrow('Unknown Decisions topic');
  }
});

it('keeps generic custom-provider calls separate from explicitly routed Codex calls', async () => {
  vi.stubEnv('OPENAI_API_KEY', 'hosted-unit');
  vi.stubEnv('LLM_API_KEY', 'generic-unit');
  vi.stubEnv('LLM_BASE_URL', 'https://legacy.invalid/v1');
  vi.stubEnv('LLM_MODEL', 'legacy-model');
  const model = new LlmService();
  expect(model.agentRoutes).toBe(true);
  expect(model.enabled).toBe(true);
  codex.mockResolvedValueOnce({ index: 1 }).mockRejectedValue(new Error('diagnostic containing private input'));
  await expect(model.json('plan', '{}', { route: 'codex', schema })).resolves.toEqual({ index: 1 });
  expect(codex).toHaveBeenCalledWith('hosted-unit', 'plan', '{}', schema, 45000, expect.any(Function));
  await expect(model.json('plan', '{}', { route: 'codex', schema })).rejects.toMatchObject({ message: 'Hosted model failed (provider_error)' });
  await expect(model.json('plan', '{}', { route: 'codex' })).rejects.toThrow('output schema');
  expect(fetcher).not.toHaveBeenCalled();
  fetcher.mockResolvedValueOnce(Response.json({ choices: [{ message: { content: '{"answered":true}' } }] }))
    .mockResolvedValueOnce(Response.json({ choices: [{ message: { content: 'ok' } }] }));
  await expect(model.json('judge', '{}')).resolves.toEqual({ answered: true });
  await expect(model.chat('chat', 'hello')).resolves.toBe('ok');
  expect(model.diagnostics().routes.generic).toMatchObject({ model: 'legacy-model', calls: 2, attempts: 2, succeeded: 2 });
  for (const [url, init] of fetcher.mock.calls) {
    expect(String(url)).toBe('https://legacy.invalid/v1/chat/completions');
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer generic-unit');
    expect(JSON.parse(String(init?.body)).model).toBe('legacy-model');
  }
});

it('uses one strict Astra text envelope for unhinted hosted-only calls and validates the nested JSON', async () => {
  vi.stubEnv('OPENAI_API_KEY', 'hosted-unit');
  const model = new LlmService();
  codex.mockResolvedValueOnce({ text: '{"answered":true,"quote":"Cotton"}' }).mockResolvedValueOnce({ text: 'ok' })
    .mockResolvedValue({ text: 'not JSON' });
  await expect(model.json('judge', 'page')).resolves.toEqual({ answered: true, quote: 'Cotton' });
  await expect(model.chat('chat', 'hello')).resolves.toBe('ok');
  await expect(model.json('judge', 'page')).rejects.toMatchObject({ errorClass: 'invalid_response' });
  expect(codex).toHaveBeenCalledTimes(4);
  expect(codex.mock.calls[0][3]).toMatchObject({ required: ['text'], additionalProperties: false });
  expect(fetcher).not.toHaveBeenCalled();
});

it('reports capability by credential and never sends an explicit route to the legacy provider', async () => {
  expect(new LlmService().enabled).toBe(false);
  vi.stubEnv('LLM_API_KEY', 'generic-unit');
  vi.stubEnv('LLM_MODEL', 'legacy-model');
  const model = new LlmService();
  expect(model.enabled).toBe(true);
  expect(model.agentRoutes).toBe(false);
  await expect(model.json('plan', '{}', { route: 'codex', schema })).rejects.toThrow('OPENAI_API_KEY');
  await expect(model.json('tag', payload(null), { route: 'decisions' })).rejects.toThrow('OPENAI_API_KEY');
  expect(fetcher).not.toHaveBeenCalled();
  expect(codex).not.toHaveBeenCalled();
});

it('suppresses every engine and preflight in off mode even with both sets of credentials', async () => {
  vi.stubEnv('SHLOOP_MODEL_MODE', 'off');
  vi.stubEnv('OPENAI_API_KEY', 'hosted-unit');
  vi.stubEnv('LLM_API_KEY', 'legacy-unit');
  vi.stubEnv('LLM_MODEL', 'legacy-model');
  const model = new LlmService();
  await model.onModuleInit();
  expect(model.enabled).toBe(false);
  expect(await model.preflight()).toEqual({ mode: 'off',
    decisions: { ok: false, model: 'gpt-6-luna', latencyMs: 0 },
    astra: { ok: false, model: 'gpt-6.2-astra', latencyMs: 0, cliVersion: null } });
  await expect(model.json('plan', '{}', { route: 'codex', schema })).rejects.toThrow('off');
  await expect(model.chat('hello', 'world')).rejects.toThrow('off');
  expect(codexVersion).not.toHaveBeenCalled();
  expect(codex).not.toHaveBeenCalled();
  expect(fetcher).not.toHaveBeenCalled();
});

it('rejects unsupported modes, missing hosted keys and a broken CLI at startup without leaking diagnostics', async () => {
  vi.stubEnv('SHLOOP_MODEL_MODE', 'other');
  expect(() => new LlmService()).toThrow('off, auto or required');
  vi.stubEnv('SHLOOP_MODEL_MODE', 'required');
  vi.stubEnv('LLM_API_KEY', 'legacy-only');
  await expect(new LlmService().onModuleInit()).rejects.toThrow('OPENAI_API_KEY');
  vi.stubEnv('OPENAI_API_KEY', 'hosted-unit');
  vi.mocked(codexVersion).mockRejectedValue(new Error('private path or credential'));
  await expect(new LlmService().onModuleInit()).rejects.toThrow(/^Required model mode needs a working Codex CLI \(codex --version\)$/);
  expect(fetcher).not.toHaveBeenCalled();
});

it('rejects an unknown default effort at startup before calling either provider', async () => {
  vi.stubEnv('SHLOOP_ASTRA_EFFORT', 'typo');
  await expect(new LlmService().onModuleInit()).rejects.toThrow('SHLOOP_ASTRA_EFFORT');
  expect(codex).not.toHaveBeenCalled();
  expect(fetcher).not.toHaveBeenCalled();
});

it('accepts a string from the environment as a per-call override and rejects invalid overrides before dispatch', async () => {
  vi.stubEnv('OPENAI_API_KEY', 'hosted-unit');
  vi.stubEnv('TEST_PAGE_EFFORT', 'low');
  const model = new LlmService();
  codex.mockResolvedValue({ index: 1 });
  await model.json('judge', '{}', { route: 'codex', schema, effort: process.env.TEST_PAGE_EFFORT });
  expect(codex.mock.calls[0][6]).toBe('low');
  await model.json('plan', '{}', { route: 'codex', schema });
  expect(codex.mock.calls[1]).toHaveLength(6);
  await expect(model.json('judge', '{}', { route: 'codex', schema, effort: '' })).rejects.toThrow('Astra effort');
  expect(codex).toHaveBeenCalledTimes(2);
});

it('validates output within the retry budget and keeps physical attempt counts and latency per route', async () => {
  vi.stubEnv('SHLOOP_MODEL_MODE', 'required');
  vi.stubEnv('OPENAI_API_KEY', 'hosted-unit');
  const model = new LlmService();
  await model.onModuleInit();
  codex.mockResolvedValueOnce({ index: 9 }).mockResolvedValueOnce({ index: 1 });
  const options = { route: 'codex' as const, schema, validate: (x: {index: number}) => x.index === 1 };
  expect(await model.json('private prompt', '{}', options)).toEqual({ index: 1 });
  expect(model.counters().astra).toMatchObject({ model: 'gpt-6.2-astra', calls: 2, retries: 1, successes: 1, failures: 1 });
  expect(model.counters().astra.p95Ms).toBeGreaterThanOrEqual(model.counters().astra.p50Ms);
  codex.mockResolvedValue({ index: 2 });
  await expect(model.json('private prompt', '{}', options)).rejects.toMatchObject({ errorClass: 'invalid_response' });
  expect(model.counters().astra).toMatchObject({ calls: 4, failures: 3, retries: 2 });
  expect(model.counters().decisions.calls).toBe(0);
  expect(JSON.stringify(model.counters())).not.toContain('private');
  expect(model.diagnostics().routes.codex).toMatchObject({ calls: 2, attempts: 4, retries: 2, succeeded: 1, failed: 1,
    lastFailure: { code: 'invalid_response' }, latencyMs: { samples: 2 } });
});

it('retains the diagnostics contract and accepts the owner environment settings as aliases', async () => {
  vi.stubEnv('SHLOOP_MODEL_MODE', undefined);
  vi.stubEnv('SHLOOP_LLM_MODE', 'required');
  vi.stubEnv('SHLOOP_ASTRA_TIMEOUT_MS', '800');
  vi.stubEnv('OPENAI_API_KEY', 'hosted-unit');
  vi.stubEnv('LLM_API_KEY', 'legacy-unit');
  vi.stubEnv('LLM_MODEL', 'legacy-model');
  const model = new LlmService();
  await model.onModuleInit();
  expect(model.diagnostics().preflight).toEqual({ mode: 'required', keyAvailable: true, codexAvailable: true,
    decisionsTimeoutMs: 30000, astraTimeoutMs: 800 });
  codex.mockResolvedValueOnce({ text: 'ok' });
  await expect(model.chat('stage', 'input')).resolves.toBe('ok');
  expect(codex.mock.calls[0][4]).toBe(800);
  expect(fetcher).not.toHaveBeenCalled();
  vi.stubEnv('SHLOOP_MODEL_MODE', 'off');
  expect(new LlmService().enabled).toBe(false);
});

it('keeps provider diagnostics sanitized and counts both failed transports in the strict counters', async () => {
  vi.stubEnv('OPENAI_API_KEY', 'hosted-unit');
  const model = new LlmService();
  fetcher.mockImplementation(async () => Response.json({ error: { message: 'private upstream prompt hosted-unit' } }, { status: 503 }));
  const failure = await model.json('private prompt', payload('top'), { route: 'decisions' }).catch(error => error);
  expect(failure).toMatchObject({ message: 'Model service unavailable', code: 'unavailable', errorClass: 'provider_error' });
  expect(failure).not.toHaveProperty('cause');
  const diagnostics = model.diagnostics();
  expect(diagnostics.routes.decisions).toMatchObject({ model: 'gpt-6-luna', calls: 1, attempts: 2, retries: 1,
    succeeded: 0, failed: 1, lastFailure: { code: 'unavailable' }, latencyMs: { samples: 1, p50: expect.any(Number), p95: expect.any(Number) } });
  expect(model.counters().decisions).toMatchObject({ calls: 2, successes: 0, retries: 1, failures: 2 });
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(JSON.stringify([diagnostics, model.counters()])).not.toMatch(/hosted-unit|private|Is it warm/);
});

it('reports exhausted Astra quota in preflight after a single attempt', async () => {
  vi.stubEnv('OPENAI_API_KEY', 'hosted-unit');
  const model = new LlmService();
  fetcher.mockResolvedValueOnce(Response.json({ answers: [{ name: 'topic', type: 'choice', choice: 'none', confidence: 1 }] }));
  codex.mockRejectedValue(new EngineFailure('quota_exceeded', 'Codex quota exceeded'));
  expect(await model.preflight()).toMatchObject({ decisions: { ok: true }, astra: { ok: false, errorClass: 'quota_exceeded' } });
  expect(model.counters().astra).toMatchObject({ calls: 1, retries: 0 });
});

it('runs both real-route preflight adapters and exposes the version and provider-reported token counts', async () => {
  vi.stubEnv('SHLOOP_MODEL_MODE', 'required');
  vi.stubEnv('SHLOOP_ASTRA_MODEL', 'fixture-astra');
  vi.stubEnv('OPENAI_API_KEY', 'hosted-unit');
  const model = new LlmService();
  await model.onModuleInit();
  fetcher.mockResolvedValueOnce(Response.json({ answers: [{ name: 'topic', type: 'choice', choice: 'none', confidence: 0.9 }],
    usage: { input_tokens: 14, output_tokens: 3, input_tokens_details: { cached_tokens: 4 } } }));
  codex.mockResolvedValueOnce({ ok: true });
  expect(await model.preflight()).toMatchObject({ mode:'required', decisions:{ok:true,model:'gpt-6-luna'},
    astra:{ok:true,model:'fixture-astra',cliVersion:'1.2.3'} });
  expect(model.diagnostics().routes.codex.model).toBe('fixture-astra');
  expect(model.counters().astra.model).toBe('fixture-astra');
  expect(codexVersion).toHaveBeenCalledTimes(1);
  expect(model.counters().decisions).toMatchObject({ calls:1, successes:1, retries:0,
    usage:{inputTokens:14,cachedInputTokens:4,outputTokens:3,reportedCalls:1} });
});
