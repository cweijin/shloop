import type { BundleItem, Product } from '../../../contracts/index.js';
import type { Shopper } from './demand.js';

interface Offer { productId: string; items: BundleItem[]; cents: number; bundle: boolean }
export interface BasketChoice { best?: { productId: string; price: number; score: number }; completeAffordable: boolean }

function bundleOffers(product: Product, catalog: Map<string, Product>): Offer[] {
  const base = product.bundle?.items;
  if (!base?.length) return [];
  let variants: Offer[] = [{ productId: product.id, items: base, cents: Math.round(product.price * 100), bundle: true }];
  for (const group of product.options) {
    // A swap_<component ID> group offers replacement product IDs for the whole component line.
    if (!group.id.startsWith('swap_')) continue;
    const source = group.id.slice(5);
    const additions: Offer[] = [];
    for (const offer of variants) {
      if (!offer.items.some(i => i.productId === source)) continue;
      for (const value of group.values) {
        if (source === value.id || !catalog.has(value.id)) continue;
        additions.push({ ...offer, cents: offer.cents + Math.round(value.surcharge * 100),
          items: offer.items.map(i => i.productId === source ? { ...i, productId: value.id } : i) });
      }
    }
    variants = variants.concat(additions);
  }
  return variants;
}

export function chooseBasket(shopper: Shopper, products: Product[]): BasketChoice {
  const catalog = new Map(products.map(p => [p.id, p]));
  const offers: Offer[] = [];
  for (const wish of shopper.wishes) {
    const p = catalog.get(wish.productId);
    if (p) offers.push({ productId: p.id, items: [wish], cents: Math.round(100 * p.price) * wish.quantity, bundle: false });
  }
  if (offers.length === shopper.wishes.length && offers.length > 1) {
    offers.push({ productId: shopper.productId, items: shopper.wishes,
      cents: offers.reduce((sum, o) => sum + o.cents, 0), bundle: false });
  }
  for (const p of products) if (p.bundle) offers.push(...bundleOffers(p, catalog));

  const choice: BasketChoice = { completeAffordable: false };
  for (const offer of offers) {
    if (offer.cents > Math.round(shopper.budget * 100)) continue;
    const quantities = new Map<string, number>();
    for (const item of offer.items) quantities.set(item.productId, (quantities.get(item.productId) ?? 0) + item.quantity);
    const full = shopper.wishes.every(w => (quantities.get(w.productId) ?? 0) >= w.quantity);
    if (offer.bundle && !full) continue;
    if (full) choice.completeAffordable = true;
    const value = shopper.wishes.reduce((sum, w) => sum + w.unitValue * Math.min(w.quantity, quantities.get(w.productId) ?? 0), 0);
    const price = offer.cents / 100;
    const score = value * (full ? 1 : shopper.partial) - price + (offer.bundle ? shopper.bonus : 0);
    if (!choice.best || score > choice.best.score) choice.best = { productId: offer.productId, price, score };
  }
  return choice;
}
