import type { Overview, ShopEvent } from './types';

const dayMs = 86_400_000;
const malaysiaDay = (timestamp: number) => new Date(timestamp + 8 * 3_600_000).toISOString().slice(0, 10);

function summarize(events: ShopEvent[]) {
  const visits = new Set(events.map((e) => e.sessionId));
  const sales = events.filter((e) => e.type === 'buy');
  const ratio = (rows: ShopEvent[]) =>
    visits.size ? new Set(rows.map((e) => e.sessionId)).size / visits.size : undefined;
  return {
    revenue: sales.reduce((sen, event) => sen + Math.round(event.value * 100), 0) / 100,
    orders: sales.length,
    cvr: ratio(sales),
    ctr: ratio(events.filter((e) => e.type === 'click')),
  };
}

export function overviewFromEvents(events: ShopEvent[], now = Date.now()): Overview {
  const today = malaysiaDay(now);
  const start = malaysiaDay(now - 29 * dayMs);
  const prior = malaysiaDay(now - 59 * dayMs);
  const current: ShopEvent[] = [];
  const previous: ShopEvent[] = [];
  const days = new Map(Array.from({ length: 60 }, (_, i) => [malaysiaDay(now - (59 - i) * dayMs), 0]));
  for (const event of events) {
    const date = malaysiaDay(Date.parse(event.at));
    if (date > today || date < prior) continue;
    (date < start ? previous : current).push(event);
    if (event.type === 'buy') days.set(date, days.get(date)! + Math.round(event.value * 100));
  }
  const months = new Map<string, { start: string; end: string; sen: number }>();
  for (const [date, sen] of days) {
    const key = date.slice(0, 7);
    const month = months.get(key) ?? { start: date, end: date, sen: 0 };
    month.end = date;
    month.sen += sen;
    months.set(key, month);
  }
  const totals = summarize(current);
  const before = summarize(previous);
  const changes: Overview['changes'] = {};
  for (const key of ['revenue', 'orders', 'cvr', 'ctr'] as const) {
    const value = totals[key],
      base = before[key];
    if (value !== undefined && base !== undefined && base > 0) changes[key] = (value - base) / base;
  }
  return {
    ...totals,
    changes,
    dailyRevenue: current.length
      ? Array.from(days)
          .slice(-30)
          .map(([date, sen]) => ({ date, value: sen / 100 }))
      : [],
    monthlySales:
      current.length || previous.length
        ? Array.from(months.values(), ({ start, end, sen }) => ({ start, end, value: sen / 100 }))
        : [],
  };
}
