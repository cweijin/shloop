import { expect, it, vi } from 'vitest';
import { PackService } from '../src/common/pack.service.js';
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

it('parses campaign weights, finite runs and continuous batch sizes', () => {
  expect(readOptions(['--mix', 'budget_buyer=70,bundle_customiser=15', '--twins', '--seed', '42']))
    .toMatchObject({ buyers: 100, batch: 25, seed: 42, twins: true, mix: { budget_buyer: 70, bundle_customiser: 15 } });
  expect(readOptions(['--forever', '--batch', '12', '--every', '0.5'])).toMatchObject({ buyers: 12, every: 0.5 });
  for (const args of [['--buyers', '0'], ['--batch', '1.5'], ['--mix', 'budget_buyer=0'],
    ['--mix', 'unknown=50'], ['--mix', 'simple_buyer=-1']]) expect(() => readOptions(args)).toThrow();
});
