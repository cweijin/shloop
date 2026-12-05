import { expect, it } from 'vitest';
import { fixtures } from '../../contracts/fixture-data.js';
import type { Patch } from '../../contracts/index.js';
import { audience, testTargets } from './targets.js';

it('includes only reachable catalog choices, in option order, on a proposed bundle', () => {
  const id = 'sock_set';
  const option = (group: string, ...choices: string[]): Patch => ({
    id: group, type: 'add_option_group', productId: id, payload: { id: group, label: group, required: false,
      values: choices.map(value => ({ id: value, label: value, surcharge: 0 })) },
  });
  const patches: Patch[] = [
    { type: 'add_bundle', id, productId: null, payload: { id, name: 'Sock set', description: '',
      price: fixtures.view.products.find(p => p.id === 'wool_socks')!.price, items: [{ productId: 'wool_socks', quantity: 1 }] } },
    option('size', 'bundle_starter'),
    option('swap_fleece_leggings', 'bundle_starter'),
    option('swap_wool_socks', 'wool_socks', 'unknown', 'thermal_top'),
    option('swap_thermal_top', 'fleece_leggings'),
  ];
  expect(audience(testTargets(patches), fixtures.view, patches)).toEqual(new Set([
    id, 'wool_socks', 'thermal_top', 'fleece_leggings',
  ]));
});
