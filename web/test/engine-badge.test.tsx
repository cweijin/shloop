import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../lib/api';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('shows actual hosted activity and fallback counts while sharing the paid preflight', async () => {
  vi.stubEnv('NEXT_PUBLIC_FIXTURES', '0');
  const stages = { tagging: { openai_decisions: 0 }, planning: { codex_astra: 0 }, lesson: { codex_astra: 2, model_failed: 1 } };
  const engines = { mode: 'required', stages, fallbacks: 0, failures: 0, modelFailedIssues: 1 };
  const health = { mode: 'required', decisions: { ok: true, model: 'gpt-6-luna' }, astra: { ok: true, model: 'gpt-6.2-sol' } };
  const fetch = vi.fn(async (url: string) => Response.json(url === '/api/agent/engines' ? engines : health));
  vi.stubGlobal('fetch', fetch);
  expect(await api.engineBadge()).toBe('Decisions (gpt-6-luna) · Codex (gpt-6.2-sol) · 2 lessons · 0 fallbacks');
  stages.tagging.openai_decisions = 738;
  stages.planning.codex_astra = 2;
  expect(await api.engineBadge()).toBe('Tagged by OpenAI Decisions (gpt-6-luna) · Planned by Codex (gpt-6.2-sol) · 2 lessons · 0 fallbacks');
  engines.fallbacks = 1;
  engines.failures = 2;
  expect(await api.engineBadge()).toContain('2 stage failures recorded · 1 unresolved agent issue');
  engines.modelFailedIssues = 0;
  expect(await api.engineBadge()).toContain('2 stage failures recorded · 0 unresolved agent issues');
  expect(fetch.mock.calls.filter(([url]) => url === '/api/system/models')).toHaveLength(1);
  engines.mode = 'off';
  expect(await api.engineBadge()).toBe('Offline mode · 2 lessons');
  fetch.mockClear();
  vi.stubEnv('NEXT_PUBLIC_FIXTURES', '1');
  expect(await api.engineBadge()).toBe('Offline mode');
  expect(fetch).not.toHaveBeenCalled();
});

it('rechecks a failed preflight after a minute without repeating a failed probe on each poll', async () => {
  vi.stubEnv('NEXT_PUBLIC_FIXTURES', '0');
  vi.useFakeTimers();
  const engines = { mode: 'auto', stages: { tagging: {}, planning: {} }, fallbacks: 0, failures: 0 };
  let working = false;
  const fetch = vi.fn(async (url: string) => Response.json(url === '/api/agent/engines' ? engines :
    { mode: 'auto', decisions: { ok: true }, astra: { ok: working, errorClass: working ? undefined : 'quota_exceeded' } }));
  vi.stubGlobal('fetch', fetch);
  expect(await api.engineBadge()).toContain('Codex Astra quota exceeded');
  working = true;
  expect(await api.engineBadge()).toContain('Codex Astra quota exceeded');
  vi.advanceTimersByTime(60000);
  expect(await api.engineBadge()).toContain('Waiting for hosted activity');
  expect(fetch.mock.calls.filter(([url]) => url === '/api/system/models')).toHaveLength(2);
});
