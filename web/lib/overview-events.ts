import { isTestTraffic } from '@contracts/experiment';
import type { Overview, ShopEvent } from './types';

export type OverviewRange = 'all' | '30' | '60';
const dayMs = 86_400_000;
const malaysiaDay = (timestamp: number) => new Date(timestamp + 8 * 3_600_000).toISOString().slice(0, 10);

function summarize(events: ShopEvent[]) {
  const visits = new Set(events.map(e => e.sessionId));
  const sales = events.filter(e => e.type === 'buy');
  const ratio = (rows: ShopEvent[]) => visits.size ? new Set(rows.map(e => e.sessionId)).size / visits.size : undefined;
  return {
    revenue: sales.reduce((sen, e) => sen + Math.round(e.value * 100), 0) / 100,
    orders: sales.length,
    cvr: ratio(sales),
    ctr: ratio(events.filter(e => e.type === 'click')),
  };
}

// An archived pack keeps its own trading dates even when the API is running months later.
export function overviewFromEvents(events: ShopEvent[], now?: number, range: OverviewRange = '30'): Overview {
  const merchant: ShopEvent[] = [];
  let testOrders = 0, testSen = 0, first = Infinity, last = -Infinity;
  for (const event of events) {
    if (isTestTraffic(event)) {
      if (event.type === 'buy') { testOrders++; testSen += Math.round(event.value * 100); }
      continue;
    }
    const at = Date.parse(event.at);
    if (!Number.isFinite(at) || (now !== undefined && malaysiaDay(at) > malaysiaDay(now))) continue;
    first = Math.min(first, at);
    last = Math.max(last, at);
    merchant.push(event);
  }
  const totalsForTests = { testOrders, testRevenue: testSen / 100 };
  if (!merchant.length) return { ...summarize([]), ...totalsForTests, previousVisits: 0, changes: {}, dailyRevenue: [], monthlySales: [] };
  const endDate = malaysiaDay(now ?? last);
  const end = Date.parse(endDate);
  const start = range === 'all' ? Date.parse(malaysiaDay(first)) : end - (Number(range) - 1) * dayMs;
  const startDate = new Date(start).toISOString().slice(0, 10);
  const previousStart = new Date(start - (end - start + dayMs)).toISOString().slice(0, 10);
  const current: ShopEvent[] = [], previous: ShopEvent[] = [];
  const days = new Map<string, number>();
  for (let at = start; at <= end; at += dayMs) days.set(new Date(at).toISOString().slice(0, 10), 0);
  for (const event of merchant) {
    const day = malaysiaDay(Date.parse(event.at));
    if (day < previousStart || day > endDate) continue;
    if (day < startDate) previous.push(event);
    else {
      current.push(event);
      if (event.type === 'buy') days.set(day, days.get(day)! + Math.round(event.value * 100));
    }
  }
  const months = new Map<string, { start: string; end: string; sen: number }>();
  for (const [day, sen] of days) {
    const key = day.slice(0, 7);
    const month = months.get(key) ?? { start: day, end: day, sen: 0 };
    month.end = day; month.sen += sen; months.set(key, month);
  }
  const totals = summarize(current), before = summarize(previous);
  const changes: Overview['changes'] = {};
  for (const key of ['revenue', 'orders', 'cvr', 'ctr'] as const) {
    const value = totals[key], base = before[key];
    if (value !== undefined && base !== undefined && base > 0) changes[key] = (value - base) / base;
  }
  return {
    ...totals, ...totalsForTests, changes, previous: before, previousVisits: new Set(previous.map(e => e.sessionId)).size,
    recordedPeriod: { start: startDate, end: endDate },
    dailyRevenue: Array.from(days, ([date, sen]) => ({ date, value: sen / 100 })),
    monthlySales: Array.from(months.values(), ({ start, end, sen }) => ({ start, end, value: sen / 100 })),
  };
}
