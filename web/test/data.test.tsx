import { beforeEach, describe, expect, it } from 'vitest';
import { fixtures } from '@contracts/fixture-data';
import { storeView, experimentView, topicView, variantLines } from '../lib/contract-views';
import { demoEvents } from '../lib/demo-traffic';
import { overviewFromEvents } from '../lib/overview-events';
import { approve, readOverview, readStore, readSuggestions, restore } from '../lib/fixtures';

describe('merchant data', () => {
  beforeEach(() => localStorage.clear());
  it('shows the same purchases in the chart, revenue and event table', () => {
    expect(demoEvents).toHaveLength(11789);
    expect(new Set(demoEvents.map((e) => e.sessionId)).size).toBe(7476);
    const overview = readOverview();
    expect(overview.revenue).toBe(18868);
    expect(overview.orders).toBe(250);
    expect(overview.dailyRevenue?.reduce((sum, point) => sum + point.value, 0)).toBe(18868);
  });

  it('counts distinct sessions and groups purchases by the Malaysian calendar day', () => {
    const event = fixtures.events[0];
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

  it('reads the Nest contracts for stores, topics and experiments', () => {
    expect(storeView(fixtures.view).products[0].base_price).toBe(fixtures.view.products[0].price);
    expect(topicView(fixtures.topics.at(-1)!)).toMatchObject({ productId: 'store', count: 1 });
    const test = fixtures.experiments[0];
    expect(experimentView(test).result?.a.buyers).toBe(test.comparison?.a.buyers);
    expect(variantLines(fixtures.view, test.proposal.patches)).toContain(fixtures.view.products[0].description);
  });

  it('applies demo approval once and restores the selected catalog snapshot', () => {
    approve('ski-pants');
    approve('ski-pants');
    expect(readSuggestions().filter((s) => s.approved)).toHaveLength(1);
    expect(() => approve('waterproof')).toThrow();
    restore('v1');
    expect(readStore().products.find((p) => p.id === 'B03')?.page.option_groups).toHaveLength(0);
    restore('v2');
    expect(readStore().products.find((p) => p.id === 'B03')?.page.option_groups).toHaveLength(1);
  });
});
