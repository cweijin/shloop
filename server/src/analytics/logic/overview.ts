import type { Overview, ShopEvent } from '../../contracts/index.js';
import { collectShoppers, shopperTotals } from './metrics.js';

export function buildOverview(events: ShopEvent[], versions: number): Overview {
  const byDay = new Map<string, ShopEvent[]>();
  for (const event of events) {
    const date = event.at.slice(0, 10);
    const day = byDay.get(date) ?? [];
    day.push(event);
    byDay.set(date, day);
  }
  const daily = [...byDay.keys()].sort().map(date => {
    const { sessions, buyers, revenue } = shopperTotals(collectShoppers(byDay.get(date)!));
    return { date, sessions, buyers, revenue };
  });
  const { sessions, cvr, questionRate, revenue } = shopperTotals(collectShoppers(events));
  return { sessions, cvr, questionRate, revenue, daily, versions };
}
