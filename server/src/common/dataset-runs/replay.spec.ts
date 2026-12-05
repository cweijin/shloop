import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import type { Message } from '../../contracts/index.js';
import { astraModel, decisionsModel } from '../engine-config.js';
import { replayDataset } from './replay.js';

const messages: Message[] = JSON.parse(readFileSync(new URL('../../../../data/packs/winter_test/messages.json', import.meta.url), 'utf8'));
function stubApi(options: { missingId?: string; preflight?: boolean; astraQuotaExceeded?: boolean; failures?: number } = {}) {
  const submitted: string[] = [];
  const request = async <T>(path: string, body?: unknown): Promise<T> => {
    let reply: unknown;
    switch (path) {
      case '/system/models':
        reply = { mode: 'required', decisions: { ok: options.preflight ?? true, model: decisionsModel },
          astra: { ok: !options.astraQuotaExceeded, model: astraModel(), errorClass: options.astraQuotaExceeded ? 'quota_exceeded' : undefined } };
        break;
      case '/agent/messages':
        submitted.push(...(body as Message[]).map(m => m.id)); reply = []; break;
      case '/agent/tags':
        reply = submitted.filter(id => id !== options.missingId).map(messageId => ({ messageId, model: decisionsModel, by: 'openai_decisions' }));
        break;
      case '/agent/engines':
        reply = { mode: 'required', failures: options.failures ?? 0, fallbacks: 0, pending: 0 }; break;
      case '/agent/issues': case '/agent/proposals': reply = []; break;
      default: throw new Error('Unexpected endpoint ' + path);
    }
    return reply as T;
  };
  return { request, submitted };
}

describe('hosted dataset replay', () => {
  it('sends every held-out message once in time order and counts each hosted result', async () => {
    const { request, submitted } = stubApi();
    const progress = vi.fn();
    const report = await replayDataset(messages.toReversed(), request, progress);
    expect(submitted).toEqual(messages.toReversed().toSorted((a, b) => Date.parse(a.at) - Date.parse(b.at)).map(m => m.id));
    expect(new Set(submitted).size).toBe(messages.length);
    expect(report.complete).toBe(true);
    expect(progress).toHaveBeenLastCalledWith(expect.objectContaining({ processed: messages.length, total: messages.length }));
  });
  it('keeps processing later batches after a missing tag and reports incomplete coverage', async () => {
    const { request, submitted } = stubApi({ missingId: messages[0].id });
    const report = await replayDataset(messages, request, vi.fn());
    expect(submitted).toHaveLength(messages.length);
    expect(report).toMatchObject({ complete: false, missing: [messages[0].id] });
  });
  it('keeps planning failures visible even with full tagging coverage', async () => {
    const { request } = stubApi({ failures: 1 });
    expect(await replayDataset(messages.slice(0, 2), request, vi.fn())).toMatchObject({ complete: false, missing: [] });
  });
  it('stops before sending buyer data when the hosted preflight fails', async () => {
    const { request, submitted } = stubApi({ preflight: false });
    await expect(replayDataset(messages, request, vi.fn())).rejects.toThrow('preflight failed');
    expect(submitted).toEqual([]);
  });
  it('explains exhausted Astra quota before intake', async () => {
    const { request, submitted } = stubApi({ astraQuotaExceeded: true });
    await expect(replayDataset(messages, request, vi.fn())).rejects.toThrow('Codex Astra quota exceeded');
    expect(submitted).toEqual([]);
  });
});
