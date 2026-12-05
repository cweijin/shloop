import type { Arm, ArmMetrics, ShopEvent, TestKind } from '../../contracts/index.js';

export interface Shopper {
  bought: boolean;
  asked: boolean;
  finished: boolean;
  revenueCents: number;
  pairId?: string | null;
}

export function collectShoppers(events: ShopEvent[], kind?: TestKind, targets?: readonly string[]): Shopper[] {
  const shoppers = new Map<string, Shopper>();
  const products = targets && !targets.includes('*') ? new Set(targets) : null;
  for (const event of events) {
    const shopper = shoppers.get(event.sessionId) ?? { bought: false, asked: false, finished: false, revenueCents: 0 };
    if (event.pairId && shopper.pairId !== event.pairId) {
      // Inconsistent metadata cannot establish a matched pair.
      shopper.pairId = shopper.pairId === undefined ? event.pairId : null;
    }
    if (event.type === 'ask' && (!products || (event.productId !== null && products.has(event.productId)))
      && !(kind === 'clarity' && event.reason?.startsWith('unclear:bundle_'))) shopper.asked = true;
    if (event.type === 'buy') {
      shopper.bought = true;
      shopper.revenueCents += Math.round(event.value * 100);
    }
    if (event.type === 'buy' || event.type === 'leave') shopper.finished = true;
    shoppers.set(event.sessionId, shopper);
  }
  return [...shoppers.values()];
}

export function shopperTotals(shoppers: Shopper[]): Omit<ArmMetrics, 'arm'> {
  const sessions = shoppers.length;
  const buyers = shoppers.filter(s => s.bought).length;
  const askers = shoppers.filter(s => s.asked).length;
  const cents = shoppers.reduce((total, s) => total + s.revenueCents, 0);
  return { sessions, buyers, askers, revenue: cents / 100,
    cvr: sessions ? buyers / sessions : 0, questionRate: sessions ? askers / sessions : 0 };
}

export function summarize(events: ShopEvent[], arm: Arm): ArmMetrics {
  const shoppers = collectShoppers(events.filter(event => event.arm === arm));
  return { arm, ...shopperTotals(shoppers.filter(s => s.finished)) };
}
