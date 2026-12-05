import type * as Contract from '@contracts/index';
import { experimentStatus } from './experiment-status';
import { recordedAttempts, type ParkedIssue } from './agentic-loop';
import { journalHistory, savedExperiment, type HistoryAttempt, type JournalAttempt } from './saved-loop-history';
import {
  variantLines,
  runningComparison,
  experimentView,
  patchView,
  proposalView,
  storeView,
  topicView,
} from './contract-views';
import { questionGroups, type Observation } from './buyer-questions';
import { overviewFromEvents } from './overview-events';
import type { Experiment, ShopEvent, StoreVersion, Suggestion } from './types';

import { replayFrame, replayStatus, startReplay, type SimulationStatus } from './simulation';
import { dataSource } from './source';

const isDemo = () => dataSource() === 'demo';
const demo = () => import('./fixtures');

class ApiError extends Error {
  constructor(
    readonly status: number,
    path: string,
  ) {
    super('The server returned ' + status + ' for ' + path + '.');
  }
}

async function request<T>(path: string, method: 'GET' | 'POST' = 'GET', headers?: HeadersInit, timeoutMs = 12000, body?: string): Promise<T> {
  const response = await fetch('/api/' + path, {
    method,
    headers: path === 'dataset-runs' || path === 'simulation' ? headers : { ...headers, 'X-Shloop-View': 'dataset' },
    body,
    // Revalidate reads so the API can return 304 for an unchanged snapshot.
    cache: method === 'GET' ? 'no-cache' : 'no-store',
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new ApiError(response.status, path);
  return response.json() as Promise<T>;
}
async function events() {
  return isDemo() ? (await demo()).readEvents() : request<ShopEvent[]>('tracking/events');
}
export const eventPageSize = 100;
type Mode = 'off' | 'auto' | 'required';
interface ModelHealth {
  mode: Mode;
  decisions: { ok: boolean; model: string; errorClass?: string };
  astra: { ok: boolean; model: string; errorClass?: string };
}
interface AgentEngines {
  mode: Mode;
  stages: { tagging: Record<string, number>; planning: Record<string, number>; lesson?: Record<string, number> };
  fallbacks: number;
  failures: number;
  modelFailedIssues?: number;
}

// A preflight invokes each hosted engine. Share it across component mounts and poll only the cheap agent counters.
let probe: { mode: Mode; retryAfter: number; result: Promise<ModelHealth | null> } | undefined;
function modelHealth(mode: Mode) {
  if (probe?.mode === mode && Date.now() < probe.retryAfter) return probe.result;
  const result = request<ModelHealth>('system/models', 'GET', undefined, 105000).catch(() => null);
  const current = { mode, retryAfter: Infinity, result };
  probe = current;
  void result.then(health => {
    if (!health?.decisions.ok || !health.astra.ok || health.mode !== mode) current.retryAfter = Date.now() + 60000;
  });
  return result;
}
async function engineBadge() {
  if (isDemo()) return 'Offline mode';
  const engines = await request<AgentEngines>('agent/engines');
  const lessonCount = engines.stages.lesson && Object.entries(engines.stages.lesson).reduce(
    (sum, [by, count]) => sum + (by === 'model_failed' ? 0 : count), 0);
  const lessons = lessonCount === undefined ? undefined : lessonCount + (lessonCount === 1 ? ' lesson' : ' lessons');
  if (engines.mode === 'off' || (engines.mode === 'auto' && engines.stages.tagging.offline > 0 &&
    !engines.stages.tagging.openai_decisions && !engines.fallbacks && !engines.failures)) {
    probe = undefined;
    return ['Offline mode', lessons].filter(Boolean).join(' · ');
  }
  const health = await modelHealth(engines.mode);
  const status: string[] = [];
  if (engines.stages.tagging.openai_decisions > 0 || health?.decisions.model)
    status.push((engines.stages.tagging.openai_decisions > 0 ? 'Tagged by OpenAI Decisions' : 'Decisions') +
      (health?.decisions.model ? ' (' + health.decisions.model + ')' : ''));
  if (engines.stages.planning.codex_astra > 0 || health?.astra.model)
    status.push((engines.stages.planning.codex_astra > 0 ? 'Planned by Codex' : 'Codex') +
      (health?.astra.model ? ' (' + health.astra.model + ')' : ''));
  if (health?.astra.errorClass === 'quota_exceeded') status.push('Codex Astra quota exceeded');
  else if (health?.decisions.errorClass === 'quota_exceeded') status.push('OpenAI Decisions quota exceeded');
  else if (!health || health.mode !== engines.mode || !health.decisions.ok || !health.astra.ok) status.push('Hosted engines unavailable');
  else if (!status.length) status.push('Waiting for hosted activity');
  if (lessons) status.push(lessons);
  status.push(engines.fallbacks + (engines.fallbacks === 1 ? ' fallback' : ' fallbacks'));
  if (engines.failures) {
    status.push(engines.failures + (engines.failures === 1 ? ' stage failure' : ' stage failures') + ' recorded');
    if (engines.modelFailedIssues !== undefined) status.push(engines.modelFailedIssues +
      (engines.modelFailedIssues === 1 ? ' unresolved agent issue' : ' unresolved agent issues'));
  }
  return status.join(' · ');
}

async function eventChanges(after?: string) {
  if (isDemo()) return replayFrame() === null ? [] : null;
  const query = new URLSearchParams({ limit: String(eventPageSize) });
  if (after) query.set('after', after);
  try {
    return await request<ShopEvent[]>('tracking/events/changes?' + query);
  } catch (error) {
    if (error instanceof ApiError && error.status === 410) return null;
    throw error;
  }
}

async function journal() {
  try {
    return await request<JournalAttempt[]>('agent/history');
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
}

async function loopHistory(): Promise<{ attempts: HistoryAttempt[]; sessionOnly: boolean }> {
  if (isDemo()) {
    const fixtures = await demo();
    return { attempts: recordedAttempts(fixtures.readSuggestions(), fixtures.readExperiments()), sessionOnly: false };
  }
  const [rows, tests] = await Promise.all([journal(), api.experiments()]);
  if (rows) return { attempts: journalHistory(rows, tests), sessionOnly: false };
  return { attempts: recordedAttempts(await api.suggestions(), tests), sessionOnly: true };
}

async function experiment(id: string): Promise<Experiment | null> {
  if (isDemo()) return (await demo()).readExperiments().find((e) => e.id === id) ?? null;
  const path = 'experiments/' + encodeURIComponent(id);
  const row = await request<Contract.Experiment>(path).catch((error) => {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  });
  if (!row) {
    const saved = (await journal())?.find(attempt =>
      attempt.lesson?.experimentId === id || attempt.evaluations?.some(entry => entry.experimentId === id),
    );
    return saved ? savedExperiment(saved, proposalView(saved.proposal), id) : null;
  }
  const detail = experimentView(row);
  // Queued experiments have no arm snapshots until they start.
  const phase = experimentStatus(row.status).phase;
  if (phase === 'queued' || phase === 'unknown') return detail;
  const readArm = (arm: 'A' | 'B') => request<Contract.StoreView>(path + '/store?arm=' + arm)
    .catch(error => {
      if (error instanceof ApiError && (error.status === 404 || error.status === 409)) return null;
      throw error;
    });
  const [a, b, events] = await Promise.all([
    readArm('A'),
    readArm('B'),
    !row.comparison && row.status === 'running' ? request<ShopEvent[]>(path + '/events') : Promise.resolve([]),
  ]);
  if (a) detail.controlProducts = storeView(a).products;
  if (a && b) detail.variants = { A: variantLines(a, row.proposal.patches), B: variantLines(b, row.proposal.patches) };
  detail.result ??= runningComparison(events, row.kind);
  return detail;
}
type DatasetRuns = {
  datasets: string[];
  run: null | { id: string; dataset: string; phase: 'checking' | 'running' | 'complete' | 'failed';
    processed: number; total: number; detail: string; shoppers?: {visits: number; trials: number; finished: number; promoted: number; retryAt?: string}; hasResults?: boolean };
};

export const api = {
  datasetRuns: () => request<DatasetRuns>('dataset-runs'),
  startDatasetRun: (dataset: string) => request<DatasetRuns>('dataset-runs', 'POST', {
    'Content-Type': 'application/json', 'X-Shloop-Dataset-Run': 'start',
  }, 12000, JSON.stringify({ dataset })),
  datasetResultsUrl: (id: string) => '/api/dataset-runs/' + encodeURIComponent(id) + '/results',
  engineBadge,
  journalAttempts: async () => isDemo() ? [] : journalHistory(await journal() ?? [], []),
  parkedIssues: async (): Promise<ParkedIssue[]> => {
    if (isDemo()) return [];
    try { return await request<ParkedIssue[]>('agent/issues'); }
    catch (error) {
      if (error instanceof ApiError && error.status === 404) return [];
      throw error;
    }
  },
  simulation: async () => isDemo() ? replayStatus() : request<SimulationStatus>('simulation'),
  startSimulation: async () => isDemo() ? startReplay() : request<SimulationStatus>(
    'simulation', 'POST', { 'X-Shloop-Simulation': 'start' },
  ),
  loopHistory,
  overview: async (period = 'all') => {
    const range = period === '30' || period === '60' ? period : 'all';
    return isDemo() ? (await demo()).readOverview(range) : overviewFromEvents(await events(), undefined, range);
  },
  store: async () =>
    isDemo() ? (await demo()).readStore() : storeView(await request<Contract.StoreView>('store')),
  topics: async () =>
    isDemo()
      ? (await demo()).readTopics()
      : (await request<Contract.TopicCount[]>('agent/topics')).map(topicView),
  buyerQuestions: async () => {
    if (isDemo()) return { groups: (await demo()).readTopics(), examplesOnly: false };
    try {
      const rows: Observation[] = [];
      let path = 'agent/questions?source=buyers';
      for (;;) {
        const page = await request<Observation[]>(path);
        rows.push(...page);
        if (page.length < 200) break;
        path = 'agent/questions?source=buyers&after=' + encodeURIComponent(page[page.length - 1].message.id);
      }
      return { groups: questionGroups(rows), examplesOnly: false };
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 404)) throw error;
      return { groups: await api.topics(), examplesOnly: true };
    }
  },
  suggestions: async (): Promise<Suggestion[]> => {
    if (isDemo()) return (await demo()).readSuggestions();
    const rows = await request<{ proposal: Contract.Proposal; verdict: Contract.Verdict }[]>('agent/proposals');
    return rows.map(({ proposal, verdict }) => ({ proposal: proposalView(proposal), verdict }));
  },
  experiments: async () =>
    isDemo()
      ? (await demo()).readExperiments()
      : (await request<Contract.Experiment[]>('experiments')).map(experimentView),
  experiment,
  versionSnapshot: async (id: string) => {
    if (isDemo()) return (await demo()).readVersion(id);
    try { return storeView(await request<Contract.StoreView>('store/versions/' + encodeURIComponent(id) + '/snapshot')); }
    catch (error) {
      if (error instanceof ApiError && error.status === 404) return null;
      throw error;
    }
  },
  versions: async (): Promise<StoreVersion[]> => {
    if (isDemo()) return (await demo()).readVersions();
    const rows = await request<Contract.StoreVersion[]>('store/versions');
    const versions = rows
      .slice()
      .reverse()
      .map((row) => ({ ...row, patches: row.patches.map(patchView) }));
    return [...versions, { id: 'v0', parentId: null, createdAt: '', reason: 'Original catalog', patches: [] }];
  },
  events,
  eventChanges,
  rollback: async (id: string) =>
    isDemo()
      ? (await demo()).restore(id)
      : request('store/versions/' + encodeURIComponent(id) + '/rollback', 'POST'),
};
