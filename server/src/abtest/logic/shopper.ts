import type { Product, ShopEventInput } from '../../contracts/index.js';
import { chooseBasket } from './simulation/basket.js';
import { drawShopper, type Shopper } from './simulation/demand.js';
import { isNeedId, keywordAnswer, question } from './simulation/needs.js';
import { secondTopSurcharge } from './simulation/thermal-duo.js';

export interface Need { id: string; keywords: string[]; question: string }

export function visit(sessionId: string, shopper: Shopper, landing: Product, products: Product[], answered: boolean,
  doubt: Pick<Need, 'id' | 'question'> | undefined = shopper.need ? {
    id: typeof shopper.need === 'string' ? shopper.need : shopper.need.kind,
    question: question(shopper.need, landing.name, shopper.dice.phrasing),
  } : undefined) {
  const events: ShopEventInput[] = [];
  const emit = (type: ShopEventInput['type'], fields: Partial<ShopEventInput> = {}) => {
    events.push({ sessionId, simulated: true, experimentId: null, arm: null, productId: landing.id, type, value: 0, ...fields });
  };
  const leave = (reason: string) => { emit('leave', { reason }); return events; };
  const { dice } = shopper;
  emit('view');
  if (dice.browse >= shopper.browse) return leave('just_browsing');
  emit('click');
  if (shopper.secondTopColour) {
    answered = secondTopSurcharge(landing, shopper.secondTopColour) !== undefined;
    // Keep the historical offer-specific event reason for clarity and conversion metrics.
    doubt = { id: 'bundle_swap', question: 'Can I choose ' + shopper.secondTopColour.label + ' for just the second top in ' + landing.name + '?' };
  }
  if (doubt && !answered) {
    const reason = 'unclear:' + doubt.id;
    if (dice.ask < shopper.ask) emit('ask', { text: doubt.question, reason });
    if (dice.tolerate >= shopper.tolerate) return leave(reason);
  }
  const { best, completeAffordable } = chooseBasket(shopper, products);
  if (shopper.wishes.reduce((sum, w) => sum + w.quantity, 0) > 1 && !completeAffordable && dice.askBundle < shopper.ask) {
    const items = shopper.wishes.map(w => w.quantity + ' × ' + products.find(p => p.id === w.productId)?.name);
    emit('ask', { text: 'Is there a bundle price if I buy ' + items.join(' and ') + ' together?', reason: 'unclear:bundle_price' });
  }
  if (!best) return leave('over_budget');
  if (best.score <= 0) return leave('not_worth_it');
  emit('add_to_cart', { productId: best.productId });
  if (dice.checkout >= shopper.checkout) return leave('cart_abandoned');
  emit('buy', { productId: best.productId, value: best.price });
  return events;
}

export function simulateShopper(sessionId: string, product: Product, need: Need, rand: () => number): ShopEventInput[] {
  // The single-page entry point receives no component catalog, so this item can only be bought as listed.
  const item = { ...product, bundle: undefined };
  const shopper = drawShopper([item], item, rand);
  const text = (item.name + '\n' + item.description).toLowerCase();
  const answered = isNeedId(need.id) ? keywordAnswer(item.name, item.description, need.id)
    : need.keywords.some(word => word.trim() && text.includes(word.toLowerCase()));
  return visit(sessionId, shopper, item, [item], answered, need);
}
