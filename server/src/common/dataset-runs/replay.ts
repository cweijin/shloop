import { currentTopic, type Message, type TagResult } from '../../contracts/index.js';
import { astraModel, decisionsModel } from '../engine-config.js';
import type { RunEngines } from './outcome.js';

export const datasets = ['winter_test', 'winter_train', 'winter', 'winter_demo', 'winter_expanded'] as const;
export type Dataset = typeof datasets[number];
export type RunProgress = { phase: 'checking' | 'running' | 'complete' | 'failed'; processed: number; total: number; detail: string; hasResults?: boolean; shoppers?: import('./simulate.js').ShopperProgress };
type HostedTag = TagResult & { by: string; model: string | null };
type Probe = { ok: boolean; model: string; errorClass?: string };
type Models = { mode: string; decisions: Probe; astra: Probe };
export type DatasetRequest = <T>(path: string, body?: unknown) => Promise<T>;

export class RunError extends Error {}

/** Replay public buyer turns in time order. Only confirmed, hosted message IDs count as processed. */
export async function replayDataset(messages: Message[], request: DatasetRequest, publish: (progress: RunProgress) => void) {
  const ids = new Set(messages.map(m => m.id));
  const total = messages.length;
  if (!total || ids.size !== total) throw new RunError('The dataset has missing or duplicate buyer turns.');
  const ordered = messages.toSorted((a, b) => Date.parse(a.at) - Date.parse(b.at));
  publish({ phase: 'checking', processed: 0, total, detail: 'Checking OpenAI Decisions and Codex Astra…' });
  const models = await request<Models>('/system/models');
  if (models.astra.errorClass === 'quota_exceeded' || models.decisions.errorClass === 'quota_exceeded') {
    const engine = models.astra.errorClass === 'quota_exceeded' ? 'Codex Astra' : 'OpenAI Decisions';
    throw new RunError(engine + ' quota exceeded. Check the OpenAI project’s billing and available credits before retrying.');
  }
  if (models.mode !== 'required' || !models.decisions.ok || models.decisions.model !== decisionsModel ||
      !models.astra.ok || models.astra.model !== astraModel()) {
    throw new RunError('OpenAI preflight failed. Check the API key and access to Decisions and Codex Astra.');
  }

  let tags: HostedTag[] = [];
  let processed = 0;
  let hosted = new Set<string>();
  for (let start = 0; start < total; start += 40) {
    const batch = ordered.slice(start, start + 40);
    publish({ phase: 'running', processed, total, detail: 'Processing buyer turns with OpenAI Decisions…' });
    await request('/agent/messages', batch);
    tags = (await request<HostedTag[]>('/agent/tags')).filter(t => ids.has(t.messageId));
    hosted = new Set(tags.filter(t => ids.has(t.messageId) && t.by === 'openai_decisions' &&
      t.model === decisionsModel).map(t => t.messageId));
    processed = hosted.size;
    publish({ phase: 'running', processed, total, detail: 'Checking hosted results…' });
  }
  await request('/agent/messages', []);
  const engines = await request<RunEngines>('/agent/engines');
  const missing = [...ids].filter(id => !hosted.has(id));
  const complete = !missing.length && tags.length === total && engines.mode === 'required' &&
    engines.fallbacks === 0 && engines.failures === 0 && engines.pending === 0;
  const scoredTags = tags.map(tag => ({ ...tag, topic: currentTopic(tag.topic) }));
  return { complete, missing, models, engines, tags: scoredTags, proposals: await request<unknown[]>('/agent/proposals'), issues: await request<unknown[]>('/agent/issues') };
}
