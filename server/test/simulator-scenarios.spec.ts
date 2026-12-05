import { expect, it, vi } from 'vitest';
import { PackService } from '../src/common/pack.service.js';
import { chooseBasket } from '../src/abtest/logic/simulation/basket.js';
import { drawShopper, shopperRandom } from '../src/abtest/logic/simulation/demand.js';
import { visit } from '../src/abtest/logic/shopper.js';
import { readOptions } from '../scripts/simulation/options.js';
import { scenarioPages } from '../scripts/simulation/scenarios.js';

it('uses the winter catalog claims, bundle discount limit and allowed swap surcharge', () => {
  vi.stubEnv('SHLOOP_PACK', 'winter_demo');
  try {
    const { store, products, policies, rules } = new PackService().load();
    const view = { versionId: 'v0', store, products, policies };
    const content = scenarioPages('description', view, rules).patch;
    if (content.type !== 'update_content') throw new Error('Expected description patch');
    expect(content.payload.value).toContain(products.find(p => p.facts.sku === 'W01')!.facts.material);
    const bundle = scenarioPages('bundle', view, rules).patch;
    if (bundle.type !== 'add_bundle') throw new Error('Expected bundle patch');
    expect(bundle.payload.price).toBe(66.4);
    for (const [discount, expected] of [[20, 0], [10, 5.7]]) {
      const swap = scenarioPages('swap', view, { ...rules, maxBundleDiscountPct: discount }).patch;
      if (swap.type !== 'add_option_group') throw new Error('Expected swap group');
      expect(swap.payload.values[0].surcharge).toBe(expected);
    }
    expect(products.some(p => p.id === 'b05')).toBe(false);
  } finally { vi.unstubAllEnvs(); }
});

it('lets the seed-1 Thermal Duo budget shopper purchase one affordable top', () => {
  vi.stubEnv('SHLOOP_PACK', 'winter_demo');
  try {
    const { products } = new PackService().load();
    const duo = products.find(p => p.id === 'thermal_duo')!;
    const buyer = drawShopper(products, duo, shopperRandom(1, 106), { budget_buyer: 100 });
    expect(buyer.budget).toBe(73.09);
    const basket = chooseBasket(buyer, products);
    expect(basket.completeAffordable).toBe(false);
    expect(basket.best?.score).toBeCloseTo(0.77);
    expect(visit('buyer', buyer, duo, products, true).at(-1)).toMatchObject({ type: 'buy', productId: 'thermal_turtleneck', value: 55 });
  } finally { vi.unstubAllEnvs(); }
});

it('changes matched Thermal Duo journeys only for shoppers whose second-top colour becomes available', () => {
  vi.stubEnv('SHLOOP_PACK', 'winter_demo');
  try {
    const { store, products, policies, rules } = new PackService().load();
    const { landing, variant, patch } = scenarioPages('colour', { store, products, policies, versionId: 'v0' }, rules);
    const a = products.find(p => p.id === landing)!, b = variant.products.find(p => p.id === landing)!;
    if (patch.type !== 'add_option_group') throw new Error('Expected a colour selector');
    expect(patch.payload.values.map(v => [v.id, v.surcharge]).sort()).toEqual([['charcoal', 0], ['navy', 0]]);
    let extraSales = 0, resolvedAsks = 0;
    for (let i = 0; i < 1000; i++) {
      const buyer = drawShopper(products, a, shopperRandom(1, i));
      const left = visit('twin', buyer, a, products, false);
      const right = visit('twin', buyer, b, variant.products, false);
      if (buyer.secondTopColour?.id !== 'navy') {
        expect(right).toEqual(left);
        continue;
      }
      expect(left.some(e => e.type === 'buy' && e.productId === landing)).toBe(false);
      expect(right.some(e => e.reason === 'unclear:bundle_swap')).toBe(false);
      if (left.some(e => e.type === 'ask' && e.reason === 'unclear:bundle_swap')) resolvedAsks++;
      if (left.at(-1)?.type === 'leave' && right.at(-1)?.type === 'buy') {
        expect(right.at(-1)).toMatchObject({ productId: landing, value: a.price });
        extraSales++;
      }
    }
    expect(resolvedAsks).toBeGreaterThan(0);
    expect(extraSales).toBeGreaterThan(0);
  } finally { vi.unstubAllEnvs(); }
});

it('parses campaign weights, finite runs and continuous batch sizes', () => {
  expect(readOptions(['--mix', 'budget_buyer=70,bundle_customiser=15', '--twins', '--seed', '42']))
    .toMatchObject({ buyers: 100, batch: 25, seed: 42, twins: true, mix: { budget_buyer: 70, bundle_customiser: 15 } });
  expect(readOptions(['--forever', '--batch', '12', '--every', '0.5'])).toMatchObject({ buyers: 12, every: 0.5 });
  for (const args of [['--buyers', '0'], ['--batch', '1.5'], ['--mix', 'budget_buyer=0'],
    ['--mix', 'unknown=50'], ['--mix', 'simple_buyer=-1']]) expect(() => readOptions(args)).toThrow();
});
