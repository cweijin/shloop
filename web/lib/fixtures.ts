import store from '@/fixtures/store.json';
import { overviewFromEvents } from './overview-events';
import { demoDate, demoEvents } from './demo-traffic';
import topics from '@/fixtures/topics.json';
import suggestions from '@/fixtures/proposals.json';
import experiments from '@/fixtures/experiments.json';
import versions from '@/fixtures/versions.json';
import type { Experiment, StoreVersion, StoreView, Suggestion, TopicGroup } from './types';

type Restore = { id: string; parentId: string; source: string; createdAt: string };
type DemoState = { approved: string[]; restores: Restore[] };
const key = 'shloop:demo:v1';
function state(): DemoState {
  try {
    const data = JSON.parse(localStorage.getItem(key) || 'null');
    if (Array.isArray(data?.approved) && Array.isArray(data?.restores)) return data;
  } catch {
    /* A fresh browser can start with the original demo. */
  }
  return { approved: [], restores: [] };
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
export const readOverview = () => overview;
export const readTopics = () => topics as TopicGroup[];
export const readEvents = () => demoEvents;
export const readExperiments = () => experiments as Experiment[];
export const readSuggestions = () =>
  (suggestions as Suggestion[]).map((s) => ({ ...s, approved: state().approved.includes(s.proposal.id) }));
export function approve(id: string) {
  const s = state();
  if (!suggestions.some((v) => v.proposal.id === id && v.verdict.status === 'needs_approval'))
    throw new Error('This suggestion cannot be approved.');
  if (!s.approved.includes(id)) s.approved.push(id);
  localStorage.setItem(key, JSON.stringify(s));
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
  const result: StoreView = structuredClone(store);
  const last = state().restores.at(-1);
  if (last) {
    result.versionId = last.id;
    if (last.source === 'v1') result.products.find((p) => p.id === 'B03')!.page.option_groups = [];
  }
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
