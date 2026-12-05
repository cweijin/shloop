import { beforeEach, describe, expect, it } from 'vitest';
import { fixtures } from '@contracts/fixture-data';
import { storeView, experimentView, proposalView, topicView, variantLines } from '../lib/contract-views';
import { demoEvents } from '../lib/demo-traffic';
import { overviewFromEvents } from '../lib/overview-events';
import {
  demoExperiments,
  readExperiments,
  readOverview,
  readStore,
  readSuggestions,
  restore,
} from '../lib/fixtures';

describe('merchant data', () => {
  beforeEach(() => localStorage.clear());
  it('displays the hypothesis of an earlier saved test without an obsolete baseline instruction', () => {
    const hypothesis = 'Showing warmth guidance should reduce questions.';
    const saved = { ...fixtures.proposal.proposal, hypothesis: hypothesis + ' Waiting for completed baseline sessions on the target products.' };
    expect(proposalView(saved).hypothesis).toBe(hypothesis);
  });

  it('shows the same purchases in the chart, revenue and event table', () => {
    expect(demoEvents).toHaveLength(11789);
    expect(new Set(demoEvents.map((e) => e.sessionId)).size).toBe(7476);
    const overview = readOverview();
    expect(overview.revenue).toBe(18868);
    expect(overview.orders).toBe(250);
    expect(overview.dailyRevenue?.reduce((sum, point) => sum + point.value, 0)).toBe(18868);
  });

  it('counts distinct sessions and groups purchases by the Malaysian calendar day', () => {
    const event = { ...fixtures.events[0], arm: null, experimentId: null };
    const overview = overviewFromEvents(
      [
        { ...event, sessionId: 'a', type: 'buy', value: 10.25, at: '2026-12-04T17:00:00Z' },
        { ...event, sessionId: 'a', type: 'buy', value: 5.1, at: '2026-12-05T01:00:00Z' },
        { ...event, sessionId: 'b', type: 'click', at: '2026-12-05T00:10:00Z' },
        { ...event, type: 'buy', value: 4, at: '2026-10-01T00:00:00Z' },
      ],
      Date.parse('2026-12-05T02:00:00Z'),
    );
    expect(overview).toMatchObject({ revenue: 15.35, orders: 2, cvr: 0.5, ctr: 0.5 });
    expect(overview.dailyRevenue?.at(-1)).toEqual({ date: '2026-12-05', value: 15.35 });
  });

  it('sums monthly sales in sen across the year boundary and labels partial months', () => {
    const buy = { ...fixtures.events[0], arm: null, experimentId: null, type: 'buy' as const };
    const now = Date.parse('2027-01-03T04:00:00Z');
    const overview = overviewFromEvents([
      { ...buy, value: 11.55, at: '2026-11-05T08:00:00Z' },
      { ...buy, value: 1.2, at: '2026-12-31T15:59:00Z' },
      { ...buy, value: 2.1, at: '2026-12-31T16:00:00Z' },
      { ...buy, value: 0.2, at: '2027-01-03T03:00:00Z' },
      { ...buy, value: 20, at: '2027-01-04T02:00:00Z' },
    ], now, '60');
    expect(overview.monthlySales).toEqual([
      { start: '2026-11-05', end: '2026-11-30', value: 11.55 },
      { start: '2026-12-01', end: '2026-12-31', value: 1.2 },
      { start: '2027-01-01', end: '2027-01-03', value: 2.3 },
    ]);
    expect(overview.revenue).toBe(15.05);
    expect(overviewFromEvents([], now).monthlySales).toEqual([]);
  });

  it('reads the Nest contracts for stores, topics and experiments', () => {
    expect(storeView(fixtures.view).products[0].base_price).toBe(fixtures.view.products[0].price);
    expect(topicView(fixtures.topics.at(-1)!)).toMatchObject({ productId: 'store', count: 1 });
    const test = fixtures.experiments[0];
    expect(experimentView(test).result?.a.buyers).toBe(test.comparison?.a.buyers);
    expect(variantLines(fixtures.view, test.proposal.patches)).toContain(
      fixtures.view.products[0].description,
    );
  });

  it('starts one validated proposal automatically and reuses the test on a repeated read', () => {
    const rows = readSuggestions();
    const valid = rows.find((row) => row.proposal.id === 'duo-colours')!;
    const blocked = rows.find((row) => row.verdict?.status === 'fail')!;
    const request = rows.find((row) => row.proposal.topic === 'demand_gap')!;
    const legacy = { ...valid, verdict: { ...valid.verdict!, status: 'needs_approval' as const } };
    expect(demoExperiments([blocked, request, legacy], [], 'v1')).toEqual([]);
    const tests = demoExperiments([blocked, request, valid], [], 'v1');
    expect(tests).toHaveLength(1);
    expect(tests[0]).toMatchObject({
      status: 'running',
      proposal: { id: valid.proposal.id },
      finished: { A: 0, B: 0 },
    });
    expect(demoExperiments(rows, tests, 'v1')).toEqual(tests);
    const ended = [{ ...tests[0], status: 'held' as const }];
    const next = demoExperiments(
      [valid, rows.find((row) => row.proposal.id === 'leggings-fit')!],
      ended,
      'v1',
    );
    expect(next.map((test) => test.proposal.id)).toEqual(['leggings-fit', 'duo-colours']);
    expect(readExperiments().filter((test) => test.status === 'running')).toHaveLength(1);
  });

  it('restores catalog history saved before manual review was removed', () => {
    localStorage.setItem('shloop:demo:v1', JSON.stringify({ approved: ['waterproof'], restores: [] }));
    expect(readSuggestions().find((s) => s.proposal.id === 'waterproof')?.verdict?.status).toBe('fail');
    restore('v1');
    expect(readStore().products.find((p) => p.id === 'B03')?.page.option_groups).toHaveLength(0);
    restore('v2');
    expect(readStore().products.find((p) => p.id === 'B03')?.page.option_groups).toHaveLength(1);
  });
});
