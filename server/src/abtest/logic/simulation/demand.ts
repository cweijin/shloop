import type { BundleItem, Product } from '../../../contracts/index.js';
import { fnv1a } from '../assign.js';
import { availableNeeds, type NeedId } from './needs.js';
import { draw, drawProfile, type Mix, type Persona } from './profile.js';
import { drawContentsNeed } from './set-contents.js';
import { drawSecondTopColour, type ColourPreference } from './thermal-duo.js';

export interface Wish extends BundleItem { unitValue: number }
export interface Shopper {
  persona: Persona; productId: string; need?: NeedId; secondTopColour?: ColourPreference;
  wishes: Wish[]; budget: number; bonus: number; partial: number;
  browse: number; ask: number; tolerate: number; checkout: number;
  dice: { browse: number; ask: number; wait: number; tolerate: number; askBundle: number; checkout: number; phrasing: number };
}

export function shopperRandom(seed: number, index: number) {
  let state = fnv1a(seed + ':' + index);
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let x = Math.imul(state ^ (state >>> 15), state | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 2 ** 32;
  };
}

const aliases: Record<string, string> = { W01: 'thermal_top', W04: 'fleece_leggings', W05: 'thermal_long_johns',
  W06: 'ankle_socks', W07: 'crew_socks', B02: 'legs_warm_set' };
export function findProduct(products: Product[], selector: string) {
  return products.find(p => p.id === selector || p.facts.sku === selector) ?? products.find(p => p.id === aliases[selector]);
}

function wishGroups(products: Product[], landing: Product) {
  const groups = products.flatMap(p => p.bundle ? [p.bundle.items] : []);
  const socks = findProduct(products, 'W07');
  for (const sku of ['W05', 'W04', 'W04']) { // leggings + crew socks has twice the demand weight
    const base = findProduct(products, sku);
    if (base && socks) groups.push([{ productId: base.id, quantity: 1 }, { productId: socks.id, quantity: 2 }]);
  }
  return groups.filter(items => items.some(item => item.productId === landing.id));
}

export function drawShopper(products: Product[], landing: Product, rand: () => number, mix?: Mix): Shopper {
  const p = drawProfile(rand, mix);
  const several = rand() < p.several;
  let items = landing.bundle?.items ?? [{ productId: landing.id, quantity: 1 }];
  const groups = several && !landing.bundle ? wishGroups(products, landing) : [];
  if (groups.length) items = groups[Math.floor(rand() * groups.length)];
  const markup = draw(p.markup, rand);
  let retail = 0;
  const wishes = items.map(item => {
    const product = products.find(x => x.id === item.productId);
    if (!product) throw new Error('Missing catalog component ' + item.productId);
    retail += product.price * item.quantity;
    return { ...item, unitValue: product.price * (1 + markup) };
  });
  const budget = draw(p.budget, rand) * (p.persona === 'budget_buyer' ? 1 : retail);
  const needs = availableNeeds(landing);
  // Reserve one need slot for contents. Reuse the same seed draw and leave downstream dice untouched.
  const ticket = rand() * (needs.length + (landing.bundle?.items.length ? 1 : 0));
  const slot = Math.floor(ticket);
  const need = landing.bundle?.items.length && slot === needs.length
    ? drawContentsNeed(landing, products, ticket - slot) : needs[slot];
  const shopper: Shopper = { persona: p.persona, productId: landing.id, need, wishes, budget: Math.round(100 * budget) / 100,
    bonus: draw(p.bonus, rand), partial: draw(p.partial, rand), browse: draw(p.browse, rand),
    ask: draw(p.ask, rand), tolerate: draw(p.tolerate, rand), checkout: draw(p.checkout, rand),
    dice: { browse: rand(), ask: rand(), wait: rand(), tolerate: rand(), askBundle: rand(), checkout: rand(), phrasing: rand() } };
  const secondTopColour = drawSecondTopColour(landing, products, p.persona, rand);
  return secondTopColour ? { ...shopper, need: undefined, secondTopColour } : shopper;
}
