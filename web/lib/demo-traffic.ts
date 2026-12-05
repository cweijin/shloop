import days from '@/fixtures/traffic.json';
import { lastFrame, replayFrame } from './simulation';
import catalog from '@/fixtures/store.json';
import type { ShopEvent } from './types';

const prices = new Map(catalog.products.map((p) => [p.id, p.base_price]));
export const demoDate = Date.parse(days.at(-1)!.day + 'T12:00:00Z');

// Expand the compact, fixed example into visits. Each purchase goes through
// view → click → cart in the same session and uses its product's catalog price.
function makeEvents(): ShopEvent[] {
  const events: ShopEvent[] = [];
  let session = 0;
  for (const { day, sessions, clicks, carts, purchases } of days) {
    const opening = Date.parse(day + 'T09:00:00+08:00');
    let click = 0,
      cart = 0,
      sale = 0;
    const advances = (index: number, count: number, total: number) =>
      Math.floor(((index + 1) * count) / total) > Math.floor((index * count) / total);
    for (let i = 0; i < sessions; i++) {
      session++;
      const clicked = advances(i, clicks, sessions);
      const carted = clicked && advances(click, carts, clicks);
      const bought = carted && advances(cart, purchases.length, carts);
      if (clicked) click++;
      if (carted) cart++;
      const productId = bought ? purchases[sale++] : catalog.products[session % catalog.products.length].id;
      const arrival = opening + Math.floor((i * 12 * 3_600_000) / sessions);
      const actions: ShopEvent['type'][] = ['view'];
      if (clicked) actions.push('click');
      if (carted) actions.push('add_to_cart');
      if (bought) actions.push('buy');
      actions.forEach((type, step) => {
        events.push({
          id: 'sample_' + session + '_' + type,
          sessionId: 's_' + session,
          productId,
          type,
          experimentId: null,
          arm: null,
          value: type === 'buy' ? prices.get(productId)! : 0,
          at: new Date(arrival + step * 20_000).toISOString(),
        });
      });
    }
  }
  return events;
}
export const demoEvents = makeEvents();

// Reveal the final trading day one cohort of complete shopper sessions at a time.
const finalDay = days.at(-1)!;
const opening = Date.parse(finalDay.day + 'T09:00:00+08:00');
const arrivals = demoEvents.flatMap((event, index) =>
  event.type === 'view' && Date.parse(event.at) >= opening ? [index] : [],
);
export function readTraffic() {
  const frame = replayFrame();
  if (frame === null || frame === lastFrame) return demoEvents;
  return demoEvents.slice(0, arrivals[Math.floor(arrivals.length * frame / lastFrame)]);
}
