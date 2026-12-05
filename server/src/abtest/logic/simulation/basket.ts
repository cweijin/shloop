import type { BundleItem, Product } from '../../../contracts/index.js';
import type { Shopper } from './demand.js';
import { secondTopSurcharge } from './thermal-duo.js';

interface Offer { productId: string; items: BundleItem[]; cents: number; bundle: boolean }
export interface BasketChoice { best?: { productId: string; price: number; score: number }; completeAffordable: boolean }

function bundleOffers(product: Product, catalog: Map<string, Product>, shopper: Shopper): Offer[] {
  const base = product.bundle?.items;
  if (!base?.length) return [];
  const surcharge = product.id === shopper.productId && shopper.secondTopColour
    ? secondTopSurcharge(product, shopper.secondTopColour) : 0;
  if (surcharge === undefined) return [];
  let variants: Offer[] = [{ productId: product.id, items: base,
    cents: Math.round(product.price * 100) + Math.round(surcharge * 100), bundle: true }];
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

function separateOffers(shopper: Shopper, catalog: Map<string, Product>): Offer[] {
  const offers: Offer[] = [];
  let fullPrice = 0;
  let availableLines = 0;
  for (const wish of shopper.wishes) {
    const p = catalog.get(wish.productId);
    if (!p) continue;
    const unitCents = Math.round(100 * p.price);
    fullPrice += unitCents * wish.quantity;
    availableLines++;
    const affordable = unitCents ? Math.floor(Math.round(shopper.budget * 100) / unitCents) : wish.quantity;
    const max = Math.min(wish.quantity, affordable);
    if (max < 1) continue;
    // Partial utility is linear in quantity. Its best value is at one of the endpoints.
    for (const quantity of max === 1 ? [1] : [1, max]) {
      offers.push({ productId: p.id, items: [{ productId: p.id, quantity }], cents: unitCents * quantity, bundle: false });
    }
  }
  if (availableLines > 1 && availableLines === shopper.wishes.length) {
    offers.push({ productId: shopper.productId, items: shopper.wishes, cents: fullPrice, bundle: false });
  }
  return offers;
}

export function chooseBasket(shopper: Shopper, products: Product[]): BasketChoice {
  const catalog = new Map(products.map(p => [p.id, p]));
  const offers = separateOffers(shopper, catalog);
  for (const p of products) if (p.bundle) offers.push(...bundleOffers(p, catalog, shopper));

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
