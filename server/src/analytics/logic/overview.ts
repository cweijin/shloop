import { isTestTraffic, type Overview, type ShopEvent } from '../../contracts/index.js';
import { collectShoppers, shopperTotals } from './metrics.js';

export function buildOverview(events: ShopEvent[], versions: number): Overview {
  const merchant = events.filter(event => !isTestTraffic(event));
  const byDay = new Map<string, ShopEvent[]>();
  for (const event of merchant) {
    const date = new Date(Date.parse(event.at) + 8 * 3_600_000).toISOString().slice(0, 10);
    const day = byDay.get(date) ?? [];
    day.push(event);
    byDay.set(date, day);
  }
  const daily = [...byDay.keys()].sort().map(date => {
    const { sessions, buyers, revenue } = shopperTotals(collectShoppers(byDay.get(date)!));
    return { date, sessions, buyers, revenue };
  });
  const { sessions, cvr, questionRate, revenue } = shopperTotals(collectShoppers(merchant));
  return { sessions, cvr, questionRate, revenue, daily, versions };
}
