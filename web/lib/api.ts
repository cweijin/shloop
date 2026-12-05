import { fixtures } from '@contracts/fixture-data';
import type { Experiment, LoggedEvent, Overview, Product, Proposal, ShopEvent, StoreVersion,
  StoreView, TopicCount, Verdict } from '@contracts/index';

type Suggestion = { proposal: Proposal; verdict: Verdict };

async function get<T>(path: string, fixture: () => T): Promise<T> {
  if (process.env.NEXT_PUBLIC_FIXTURES === '1') return structuredClone(fixture());
  const response = await fetch('/api' + path, { cache: 'no-store' });
  if (!response.ok) throw new Error('GET ' + path + ' returned ' + response.status);
  return response.json();
}

async function post(path: string): Promise<unknown> {
  if (process.env.NEXT_PUBLIC_FIXTURES === '1') return { ok: true };
  const response = await fetch('/api' + path, { method: 'POST' });
  if (!response.ok) throw new Error('POST ' + path + ' returned ' + response.status);
  return response.json();
}

export const api = {
  overview: () => get<Overview>('/analytics/overview', () => fixtures.overview),
  products: async (): Promise<Product[]> => (await get<StoreView>('/store', () => fixtures.view)).products,
  versions: () => get<StoreVersion[]>('/store/versions', () => []),
  rollback: (id: string) => post('/store/versions/' + encodeURIComponent(id) + '/rollback'),
  topics: () => get<TopicCount[]>('/agent/topics', () => fixtures.topics),
  proposals: () => get<Suggestion[]>('/agent/proposals', () => [fixtures.proposal]),
  approve: (id: string) => post('/agent/proposals/' + encodeURIComponent(id) + '/approve'),
  experiments: () => get<Experiment[]>('/experiments', () => fixtures.experiments),
  experiment: (id: string) => get<Experiment>('/experiments/' + encodeURIComponent(id), () => {
    const match = fixtures.experiments.find(experiment => experiment.id === id);
    if (!match) throw new Error('Unknown experiment');
    return match;
  }),
  experimentEvents: (id: string) => get<ShopEvent[]>('/experiments/' + encodeURIComponent(id) + '/events',
    () => fixtures.events.filter(event => event.experimentId === id)),
  events: () => get<LoggedEvent[]>('/events', () => []),
};
