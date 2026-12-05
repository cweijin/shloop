import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { api } from '../lib/api';
import { storeView, experimentView } from '../lib/contract-views';
import OverviewPage from '../components/overview';
import Events from '../components/events';
import { fixtures } from '@contracts/fixture-data';
import { EventHistory } from '../lib/event-history';
import { overviewFromEvents } from '../lib/overview-events';
import type { ShopEvent } from '../lib/types';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

function purchase(id: string, day: string, value: number, extra: Partial<ShopEvent> = {}): ShopEvent {
  return { ...fixtures.events[0], id, sessionId: id, at: day + 'T09:00:00Z', value,
    type: 'buy', arm: null, experimentId: null, ...extra };
}

it('includes all trading days and isolates a simulated baseline and both experiment arms', () => {
  const rows = [
    purchase('real1', '2026-11-01', 12.1), purchase('real2', '2026-11-30', 15.15),
    purchase('sim_neg_21_42_left', '2026-12-10', 300), purchase('custom', '2026-12-10', 400, { simulated: true }),
    purchase('a', '2026-11-30', 500, { experimentId: 'trial', arm: 'A' }),
    purchase('b', '2026-11-30', 600, { experimentId: 'trial', arm: 'B' }),
  ];
  const overview = overviewFromEvents(rows, undefined, 'all');
  expect(overview).toMatchObject({ revenue: 27.25, orders: 2, testOrders: 4, testRevenue: 1800,
    previousVisits: 0, changes: {}, monthlySales: [{ start: '2026-11-01', end: '2026-11-30', value: 27.25 }] });
  expect(overview.dailyRevenue?.[0]).toEqual({ date: '2026-11-01', value: 12.1 });
  expect(overview.dailyRevenue?.at(-1)).toEqual({ date: '2026-11-30', value: 15.15 });
  const events = new EventHistory().append(rows);
  expect(events.groups.real).toMatchObject({ total: 2, sessions: 2, counts: { buy: 2 } });
  expect(events.rows('buy', 50, 'test').map(e => e.id).sort()).toEqual(['a', 'b', 'custom', 'sim_neg_21_42_left']);
});

it('keeps the last recorded period anchored to merchant activity and reports meaningful comparisons', () => {
  const now = Date.parse('2028-08-26T00:00:00Z');
  const rows = [purchase('past', '2026-10-15', 10), purchase('now', '2026-11-25', 15)];
  expect(overviewFromEvents(rows, undefined, '30')).toMatchObject({ changes: { revenue: 0.5, orders: 0 }, previousVisits: 1 });
  expect(overviewFromEvents([], now)).toMatchObject({ revenue: 0, orders: 0, previousVisits: 0, changes: {}, dailyRevenue: [] });
  expect(overviewFromEvents([purchase('test', '2026-08-20', 9, { simulated: true })])).toMatchObject({
    revenue: 0, orders: 0, testOrders: 1, testRevenue: 9, previousVisits: 0, monthlySales: [],
  });
});

it('shows a zero-sales merchant summary with test purchases without an empty comparison row', async () => {
  vi.stubEnv('NEXT_PUBLIC_FIXTURES', '0');
  vi.spyOn(api, 'overview').mockResolvedValue(overviewFromEvents([purchase('sim_0_1', '2026-11-19', 63)]));
  vi.spyOn(api, 'suggestions').mockResolvedValue([]);
  vi.spyOn(api, 'experiments').mockResolvedValue([]);
  vi.spyOn(api, 'store').mockResolvedValue(storeView(fixtures.view));
  render(<OverviewPage />);
  expect(await screen.findByText('Test shoppers: 1 order, RM63.00 (not counted in sales)')).toBeDefined();
  expect(screen.queryByText('No earlier data')).toBeNull();
  expect(screen.queryByText(/Compared with the previous/)).toBeNull();
  expect(screen.getByText('RM0.00')).toBeDefined();
});

it('filters visible rows and event counts and labels shoppers, merchandise, and reasons', async () => {
  vi.stubEnv('NEXT_PUBLIC_FIXTURES', '0');
  const real = purchase('real', '2026-11-02', 83, { productId: 'thermal_top' });
  const simulated = { ...real, id: 'gen', sessionId: 'sim_42_1', type: 'leave' as const, value: 0, reason: 'left_cart' };
  vi.spyOn(api, 'store').mockResolvedValue(storeView(fixtures.view));
  const trial = experimentView(fixtures.experiments[0]);
  trial.proposal.patches = [{ id: 'bundle-patch', type: 'add_bundle', target: 'store', sourceRefs: [],
    payload: { id: 'trial_bundle', name: 'Warm winter set' } }];
  vi.spyOn(api, 'experiments').mockResolvedValue([trial]);
  const bundle = { ...real, id: 'bundle-order', productId: 'trial_bundle', experimentId: trial.id, arm: 'B' as const };
  vi.spyOn(api, 'events').mockResolvedValue([real, simulated, bundle]);
  vi.spyOn(api, 'eventChanges').mockResolvedValue([]);
  render(<Events />);
  await screen.findByText('Test · Unassigned');
  fireEvent.change(screen.getByLabelText('Filter shoppers'), { target: { value: 'test' } });
  let table = within(screen.getByRole('table'));
  expect(table.getByText('Left items in cart')).toBeDefined();
  expect(table.queryByText('Real shopper')).toBeNull();
  expect(table.getByRole('link', { name: fixtures.view.products.find(p => p.id === 'thermal_top')!.name })).toBeDefined();
  expect(table.getByRole('link', { name: 'Warm winter set' }).getAttribute('href')).toBe('/experiments/' + trial.id);
  fireEvent.change(screen.getByLabelText('Filter shoppers'), { target: { value: 'real' } });
  table = within(screen.getByRole('table'));
  expect(table.getByText('Purchase')).toBeDefined();
  expect(table.queryByText('Test · Unassigned')).toBeNull();
});
