import { describe, expect, it } from 'vitest';
import type { Product } from '../../contracts/index.js';
import { simulateShopper, visit } from './shopper.js';
import { chooseBasket } from './simulation/basket.js';
import { drawShopper, shopperRandom, type Shopper } from './simulation/demand.js';
import { availableNeeds, keywordAnswer, question, type NeedId } from './simulation/needs.js';

const product = (id: string, price: number): Product => ({
  id, price, name: id, description: '', options: [], category: 'clothing', faq: [], facts: {},
});
const johns = product('W05', 49), crew = product('W07', 17), ankle = product('W06', 15);
const base = [johns, crew, ankle];
const wishes = [{ productId: johns.id, quantity: 1, unitValue: 49 * 1.2 },
  { productId: crew.id, quantity: 2, unitValue: 17 * 1.2 }];
const shopper: Shopper = { persona: 'budget_buyer', productId: johns.id, wishes,
  budget: 70, partial: .6, bonus: 3, browse: 1, ask: 1, tolerate: .5, checkout: .7,
  dice: { browse: .1, ask: .1, wait: .99, tolerate: .2, askBundle: .2, checkout: .6, phrasing: 0 } };
const set: Product = { ...product('B05', 65), bundle: { items: wishes } };

describe('basket choice', () => {
  it('reproduces the RM65 worked example with quantities and a fixed valuation', () => {
    expect(chooseBasket(shopper, base).best?.score).toBeCloseTo(-4.76);
    const offer = chooseBasket(shopper, [...base, set]);
    expect(offer.completeAffordable).toBe(true);
    expect(offer.best).toMatchObject({ productId: 'B05', price: 65 });
    expect(offer.best!.score).toBeCloseTo(37.6);
    expect(visit('s', shopper, johns, base, true).map(e => e.type)).toEqual(['view', 'click', 'ask', 'leave']);
    const treatment = visit('s', shopper, johns, [...base, set], true);
    expect(treatment.map(e => e.type)).toEqual(['view', 'click', 'add_to_cart', 'buy']);
    expect(treatment.at(-1)).toMatchObject({ productId: 'B05', value: 65 });
  });
  it('purchases all items separately at RM83 and partial units at their catalog prices', () => {
    expect(chooseBasket({ ...shopper, budget: 83 }, base).best?.price).toBe(83);
    expect(chooseBasket({ ...shopper, budget: 35, partial: 1 }, base).best).toMatchObject({ productId: 'W07', price: 34 });
    const threePairs = { ...shopper, wishes: [{ productId: crew.id, quantity: 3, unitValue: 20 }], partial: 1, budget: 50.99 };
    expect(chooseBasket(threePairs, base)).toEqual({ best: { productId: crew.id, price: 34, score: 6 }, completeAffordable: false });
    expect(visit('s', { ...shopper, budget: 0 }, johns, base, true).at(-1)?.reason).toBe('over_budget');
  });
  it('requires an offered swap, keeps its quantity, and charges the surcharge once', () => {
    const unswapped = { ...set, bundle: { items: [{ productId: johns.id, quantity: 1 }, { productId: ankle.id, quantity: 2 }] } };
    const value = { id: crew.id, label: 'Crew socks', surcharge: 4 };
    const offer = { ...unswapped, options: [{ id: 'swap_W06', label: 'Sock swap', required: false, values: [value] }] };
    expect(chooseBasket(shopper, [...base, unswapped]).completeAffordable).toBe(false);
    expect(chooseBasket(shopper, [...base, offer]).best?.price).toBe(69);
    expect(chooseBasket({ ...shopper, budget: 68.99 }, [...base, offer]).completeAffordable).toBe(false);
    expect(chooseBasket(shopper, [...base, { ...offer, options: [{ ...offer.options[0], id: 'colour' }] }]).completeAffordable).toBe(false);
  });
});

describe('shopper visits', () => {
  const eligible = { ...johns, facts: { size: 'Sizes S to XL' } };
  const buyer = { ...shopper, need: 'size' as const, budget: 85 };
  it('keeps tolerance and checkout dice fixed whether a question was asked or answered', () => {
    const a = visit('a', buyer, eligible, base, false);
    const b = visit('b', buyer, { ...eligible, name: 'Sizes S to XL' }, base, true);
    expect(a.map(e => e.type)).toEqual(['view', 'click', 'ask', 'add_to_cart', 'buy']);
    expect(b.map(e => e.type)).toEqual(['view', 'click', 'add_to_cart', 'buy']);
    const intolerant = { ...buyer, tolerate: .2 };
    expect(visit('a', intolerant, eligible, base, false).at(-1)?.reason).toBe('unclear:size');
    expect(visit('a', { ...intolerant, ask: 0 }, eligible, base, false).at(-1)?.reason).toBe('unclear:size');
    expect(visit('b', { ...buyer, checkout: .6 }, eligible, base, true).at(-1)?.reason).toBe('cart_abandoned');
    expect(visit('b', { ...buyer, browse: .1 }, eligible, base, true).map(e => e.type)).toEqual(['view', 'leave']);
  });
  it('draws identical traits and dice from the same seed and terminates every visit exactly once', () => {
    for (let i = 0; i < 1000; i++) {
      const draw = () => drawShopper([eligible, crew], eligible, shopperRandom(19, i));
      const s = draw();
      expect(draw()).toEqual(s);
      expect(s.need).toBe('size');
      const events = visit('s', s, eligible, base, false);
      expect(events.filter(e => e.type === 'buy' || e.type === 'leave')).toHaveLength(1);
      expect(['buy', 'leave']).toContain(events.at(-1)?.type);
    }
    const need = { id: 'size', question: 'Which size?', keywords: ['size'] };
    expect(simulateShopper('s', eligible, need, shopperRandom(1, 2))).toEqual(simulateShopper('s', eligible, need, shopperRandom(1, 2)));
  });
  it('selects only catalog-supported needs and produces four phrasings per need', () => {
    expect(availableNeeds({ ...johns, facts: { sku: 'W05' } })).toEqual([]);
    expect(availableNeeds({ ...johns, facts: { care: 'Wash cold', material: 'Wool' } }).sort()).toEqual(['care', 'material']);
    for (const id of ['size', 'material', 'warmth', 'care', 'ingredients', 'lead_time'] as NeedId[]) {
      expect(new Set([0, .25, .5, .75].map(d => question(id, 'Product', d))).size).toBe(4);
    }
  });
});
describe('page evidence', () => {
  it.each<[NeedId, string, string]>([
    ['size', 'Sizes S–XL', 'the size of a water bottle'], ['material', 'Merino wool blend', 'soft premium fabric'],
    ['warmth', 'rated to −5°C', 'top-rated'], ['care', 'Machine wash cold', 'available in store'],
    ['ingredients', 'contains nuts', 'the set contains two pairs'], ['lead_time', 'order 3 days ahead', 'new cake'],
  ])('uses specific visible words for %s', (id, yes, no) => {
    expect(keywordAnswer(yes, '', id)).toBe(true);
    expect(keywordAnswer('', yes, id)).toBe(true);
    expect(keywordAnswer('', no, id)).toBe(false);
  });
});
