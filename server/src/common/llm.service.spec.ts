import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EngineFailure } from './engine-runner.js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TOPICS } from '../contracts/index.js';
import { runCodexJson } from './codex-harness.js';
import { LlmService } from './llm.service.js';

vi.mock('./codex-harness.js', () => ({ runCodexJson: vi.fn() }));
const codex = vi.mocked(runCodexJson);
const schema = { type: 'object', properties: { index: { type: 'integer' } }, required: ['index'], additionalProperties: false };
const payload = (productId: string | null, catalog = [{ id: 'top', name: 'Crew top', sku: 'W01' }]) => JSON.stringify({
  earlier: [{ productId: null, text: 'The top' }], latest: { productId, text: 'Is it warm?' }, catalog });
const fetcher = vi.fn<typeof fetch>();
beforeEach(() => {
  for (const name of ['OPENAI_API_KEY', 'OPENAI_BASE_URL', 'LLM_API_KEY', 'LLM_BASE_URL', 'LLM_MODEL']) vi.stubEnv(name, '');
  vi.stubEnv('SHLOOP_LLM_MODE', 'auto');
  vi.stubEnv('SHLOOP_ASTRA_TIMEOUT_MS', undefined);
  fetcher.mockReset();
  fetcher.mockRejectedValue(new Error('Unexpected request'));
  codex.mockReset();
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
  expect(requests[0].questions[0].choices.map((v: {value: string}) => v.value)).toEqual(TOPICS);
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
    fetcher.mockResolvedValueOnce(Response.json({ answers: [topic, answer] }));
    await expect(model.json('tag', payload(null), { route: 'decisions' })).rejects.toThrow();
  }
  const catalog = Array.from({ length: 255 }, (_, i) => ({ id: String(i), sku: String(i), name: 'Item ' + i }));
  await expect(model.json('tag', payload(null, catalog), { route: 'decisions' })).rejects.toThrow('choice limit');
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(codex).not.toHaveBeenCalled();
});

it('keeps generic custom-provider calls separate from explicitly routed Codex calls', async () => {
  vi.stubEnv('OPENAI_API_KEY', 'hosted-unit');
  vi.stubEnv('LLM_API_KEY', 'generic-unit');
  vi.stubEnv('LLM_BASE_URL', 'https://legacy.invalid/v1');
  vi.stubEnv('LLM_MODEL', 'legacy-model');
  const model = new LlmService();
  expect(model.agentRoutes).toBe(true);
  expect(model.enabled).toBe(true);
  codex.mockResolvedValueOnce({ index: 1 }).mockRejectedValueOnce(new EngineFailure('unavailable', 'Codex request failed'))
    .mockRejectedValueOnce(new EngineFailure('unavailable', 'Codex request failed'));
  await expect(model.json('plan', '{}', { route: 'codex', schema })).resolves.toEqual({ index: 1 });
  expect(codex).toHaveBeenCalledWith('hosted-unit', 'plan', '{}', schema, 45_000);
  await expect(model.json('plan', '{}', { route: 'codex', schema })).rejects.toThrow('Codex request failed');
  await expect(model.json('plan', '{}', { route: 'codex' })).rejects.toThrow('output schema');
  expect(fetcher).not.toHaveBeenCalled();
  fetcher.mockResolvedValueOnce(Response.json({ choices: [{ message: { content: '{"answered":true}' } }] }))
    .mockResolvedValueOnce(Response.json({ choices: [{ message: { content: 'ok' } }] }));
  await expect(model.json('judge', '{}')).resolves.toEqual({ answered: true });
  await expect(model.chat('chat', 'hello')).resolves.toBe('ok');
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
    .mockResolvedValueOnce({ text: 'not JSON' });
  await expect(model.json('judge', 'page')).resolves.toEqual({ answered: true, quote: 'Cotton' });
  await expect(model.chat('chat', 'hello')).resolves.toBe('ok');
  await expect(model.json('judge', 'page')).rejects.toThrow('invalid JSON text');
  expect(codex).toHaveBeenCalledTimes(3);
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

it('off disables generic, hosted and direct calls even with both credentials', async () => {
  vi.stubEnv('SHLOOP_LLM_MODE', 'off');
  vi.stubEnv('OPENAI_API_KEY', 'hosted-unit');
  vi.stubEnv('LLM_API_KEY', 'generic-unit');
  vi.stubEnv('LLM_MODEL', 'legacy');
  const model = new LlmService();
  expect(model.enabled).toBe(false);
  expect(model.agentRoutes).toBe(false);
  await expect(model.chat('chat', 'user')).rejects.toMatchObject({ code: 'disabled' });
  await expect(model.json('tag', payload('top'), { route: 'decisions' })).rejects.toMatchObject({ code: 'disabled' });
  await expect(model.json('plan', 'user', { route: 'codex', schema })).rejects.toMatchObject({ code: 'disabled' });
  expect(fetcher).not.toHaveBeenCalled();
  expect(codex).not.toHaveBeenCalled();
});

it('required preflights the key and an executable file and routes unhinted calls through Astra', async () => {
  vi.stubEnv('SHLOOP_LLM_MODE', 'required');
  vi.stubEnv('LLM_API_KEY', 'legacy-credential');
  vi.stubEnv('LLM_MODEL', 'legacy-model');
  const path = mkdtempSync(join(tmpdir(), 'shloop-preflight-'));
  const binary = join(path, process.platform === 'win32' ? 'codex.exe' : 'codex');
  vi.stubEnv('PATH', path);
  try {
    expect(() => new LlmService()).toThrow('OPENAI_API_KEY');
    vi.stubEnv('OPENAI_API_KEY', 'hosted-unit');
    expect(() => new LlmService()).toThrow('executable');
    writeFileSync(binary, '');
    if (process.platform !== 'win32') {
      chmodSync(binary, 0o600);
      expect(() => new LlmService()).toThrow('executable');
      chmodSync(binary, 0o700);
    }
    vi.stubEnv('SHLOOP_ASTRA_TIMEOUT_MS', '800');
    const model = new LlmService();
    expect(model.mode).toBe('required');
    expect(model.diagnostics().preflight).toEqual({ mode: 'required', keyAvailable: true, codexAvailable: true,
      decisionsTimeoutMs: 30_000, astraTimeoutMs: 800 });
    codex.mockResolvedValueOnce({ text: 'ok' });
    await expect(model.chat('stage', 'input')).resolves.toBe('ok');
    expect(codex.mock.calls[0][4]).toBe(800);
    expect(fetcher).not.toHaveBeenCalled();
  } finally { rmSync(path, { recursive: true, force: true }); }
});

it('retries transient Decisions errors once, counts outcomes and never exposes upstream input or credentials', async () => {
  vi.stubEnv('OPENAI_API_KEY', 'hosted-unit');
  const model = new LlmService();
  const sensitive = 'private upstream prompt hosted-unit';
  const outage = () => Response.json({ error: { message: sensitive } }, { status: 503 });
  fetcher.mockResolvedValueOnce(outage()).mockResolvedValueOnce(outage());
  const failure = await model.json('secret prompt', payload('top'), { route: 'decisions' }).catch(error => error);
  expect(failure).toMatchObject({ message: 'Model service unavailable', code: 'unavailable' });
  expect(failure).not.toHaveProperty('cause');
  const diagnostics = model.diagnostics();
  expect(diagnostics.routes.decisions).toMatchObject({ model: 'gpt-6-luna', calls: 1, attempts: 2, retries: 1,
    succeeded: 0, failed: 1, lastFailure: { code: 'unavailable' }, latencyMs: { samples: 1, p50: expect.any(Number), p95: expect.any(Number) } });
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(JSON.stringify(diagnostics)).not.toMatch(/hosted-unit|secret prompt|private upstream|Is it warm/);
  expect(codex).not.toHaveBeenCalled();
});

it('recovers from one transient Astra failure and does not retry invalid output', async () => {
  vi.stubEnv('OPENAI_API_KEY', 'hosted-unit');
  const model = new LlmService();
  codex.mockRejectedValueOnce(new EngineFailure('timeout', 'Codex request timed out')).mockResolvedValueOnce({ index: 2 })
    .mockResolvedValueOnce({ text: 'invalid input that must stay private' });
  await expect(model.json('plan', '{}', { route: 'codex', schema })).resolves.toEqual({ index: 2 });
  await expect(model.json('judge', 'user')).rejects.toMatchObject({ code: 'invalid_response', message: 'Codex returned invalid JSON text' });
  expect(model.diagnostics().routes.codex).toMatchObject({ calls: 2, attempts: 3, retries: 1, succeeded: 1, failed: 1,
    latencyMs: { samples: 2 }, lastFailure: { code: 'invalid_response' } });
});
