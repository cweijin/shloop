import store from '@/fixtures/store.json';
import { overviewFromEvents, type OverviewRange } from './overview-events';
import { demoDate, demoEvents, readTraffic } from './demo-traffic';
import { proposalFrame, replayFrame, replayProposal, replayTopic, testFrame, validationFrame } from './simulation';
import topics from '@/fixtures/topics.json';
import suggestions from '@/fixtures/proposals.json';
import experiments from '@/fixtures/experiments.json';
import versions from '@/fixtures/versions.json';
import type { Experiment, StoreVersion, StoreView, Suggestion, TopicGroup } from './types';

type Restore = { id: string; parentId: string; source: string; createdAt: string };
type DemoState = { restores: Restore[] };
const key = 'shloop:demo:v1';
function state(): DemoState {
  try {
    const data = JSON.parse(localStorage.getItem(key) || 'null');
    if (Array.isArray(data?.restores)) return { restores: data.restores };
  } catch {
    /* A fresh browser can start with the original demo. */
  }
  return { restores: [] };
}
const demand = new Map<string, Set<string>>();
for (const group of topics) {
  for (const message of group.messages) {
    if (!('requestedItem' in message) || !message.requestedItem) continue;
    const customers = demand.get(message.requestedItem) ?? new Set<string>();
    customers.add(message.customerId);
    demand.set(message.requestedItem, customers);
  }
}
const overview = {
  ...overviewFromEvents(demoEvents, demoDate),
  demand: Array.from(demand, ([name, customers]) => ({ name, count: customers.size })).sort(
    (a, b) => b.count - a.count,
  ),
};
export function readOverview(range: OverviewRange = '30') {
  const events = readTraffic();
  return events === demoEvents && range === '30' ? overview : { ...overviewFromEvents(events, demoDate, range), demand: overview.demand };
}
export function readTopics(): TopicGroup[] {
  const frame = replayFrame();
  if (frame === null || frame >= proposalFrame) return topics;
  return topics.map(group => {
    if (group.id !== replayTopic) return group;
    const messages = group.messages.toSorted((a, b) => a.at.localeCompare(b.at)).slice(0, frame + 1);
    return { ...group, messages, messageIds: messages.map(m => m.id), count: new Set(messages.map(m => m.customerId)).size };
  });
}
export const readEvents = readTraffic;
export function readSuggestions(): Suggestion[] {
  const frame = replayFrame();
  const rows = suggestions as Suggestion[];
  if (frame === null || frame >= validationFrame) return rows;
  return rows.flatMap(row => {
    if (row.proposal.id !== replayProposal) return [row];
    return frame < proposalFrame ? [] : [{ proposal: row.proposal }];
  });
}

// The demo has the same single test slot as the API. Recorded measurements belong
// to their original proposal; a newly started test begins with zero finished sessions.
export function demoExperiments(
  proposals: Suggestion[],
  recorded: Experiment[],
  controlVersionId: string,
): Experiment[] {
  const history = recorded.filter((test) => test.status !== 'running');
  const finished = new Set(history.map((test) => test.proposal.id));
  const eligible = proposals.filter(
    ({ proposal, verdict }) =>
      verdict?.status === 'pass' && proposal.patches.length > 0 && !finished.has(proposal.id),
  );
  const running = recorded.find(
    (test) => test.status === 'running' && eligible.some(({ proposal }) => proposal.id === test.proposal.id),
  );
  if (running) return [running, ...history];
  const next = eligible.toSorted((a, b) => a.proposal.createdAt.localeCompare(b.proposal.createdAt))[0];
  if (!next) return history;
  return [
    {
      id: 'test_' + next.proposal.id.replaceAll('-', '_'),
      proposal: next.proposal,
      controlVersionId,
      status: 'running',
      buyersPerArm: null,
      finished: { A: 0, B: 0 },
      result: null,
      decision: null,
    },
    ...history,
  ];
}

const tests = demoExperiments(suggestions as Suggestion[], experiments as Experiment[], store.versionId);
export function readExperiments(): Experiment[] {
  const frame = replayFrame();
  if (frame === null || frame > testFrame) return tests;
  return tests.flatMap(test => {
    if (test.proposal.id !== replayProposal) return [test];
    return frame < testFrame ? [] : [{ ...test, result: null, buyersPerArm: null, finished: { A: 0, B: 0 } }];
  });
}
export function readVersions(): StoreVersion[] {
  const restores = state()
    .restores.slice()
    .reverse()
    .map((r) => ({
      id: r.id,
      parentId: r.parentId,
      createdAt: r.createdAt,
      patches: [],
      reason: 'Restored catalog from ' + r.source,
    }));
  return [...restores, ...(versions as StoreVersion[])];
}
export function readStore(): StoreView {
  return readVersion(state().restores.at(-1)?.id ?? store.versionId)!;
}
export function readVersion(id: string): StoreView | null {
  const result: StoreView = structuredClone(store);
  const source = state().restores.find(r => r.id === id)?.source ?? id;
  if (source !== 'v1' && source !== store.versionId) return null;
  result.versionId = id;
  if (source === 'v1') result.products.find((p) => p.id === 'B03')!.page.option_groups = [];
  return result;
}
export function restore(id: string) {
  const s = state();
  if (!readVersions().some((v) => v.id === id)) throw new Error('Unknown store version.');
  const parentId = s.restores.at(-1)?.id || store.versionId;
  if (id === parentId) return;
  const source = s.restores.find((r) => r.id === id)?.source || id;
  s.restores.push({
    id: 'v' + (versions.length + s.restores.length + 1),
    parentId,
    source,
    createdAt: new Date().toISOString(),
  });
  localStorage.setItem(key, JSON.stringify(s));
}
