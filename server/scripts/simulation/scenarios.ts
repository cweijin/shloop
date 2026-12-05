import type { Patch, Product, Rules, StoreView } from '../../src/contracts/index.js';
import { findProduct } from '../../src/abtest/logic/simulation/demand.js';
import { dealsMix, type Mix } from '../../src/abtest/logic/simulation/profile.js';

export const scenarioNames = ['name', 'description', 'bundle', 'swap', 'colour'] as const;
export type ScenarioName = typeof scenarioNames[number];
export interface Scenario { variant: StoreView; patch: Patch; landing: string; mix?: Mix }

function minimumSetPrice(retailCents: number, id: string, rules: Rules) {
  const discountedCents = Math.ceil(retailCents * (100 - rules.maxBundleDiscountPct) / 100);
  return Math.max(discountedCents, Math.round((rules.priceFloor[id] ?? 0) * 100));
}

export function scenarioPages(name: ScenarioName, original: StoreView, rules: Rules): Scenario {
  const variant = structuredClone(original);
  variant.versionId = 'preview';
  const product = (sku: string) => {
    const item = findProduct(variant.products, sku);
    if (!item) throw new Error('Winter demo catalog is missing ' + sku);
    return item;
  };
  if (name === 'name' || name === 'description') {
    const p = product(name === 'name' ? 'W04' : 'W01');
    const sizes = p.options.find(g => g.id === 'size')?.values.map(v => v.label);
    const details = [sizes?.length ? 'Sizes ' + sizes.join(', ') : '', p.facts.care];
    if (name === 'description' && p.facts.material) details.push('Made of ' + p.facts.material);
    p[name] = [p[name], ...details].filter(Boolean).join(' · ');
    return { variant, landing: p.id, patch: { id: 'scenario_' + name, type: 'update_content', productId: p.id,
      payload: { field: name, value: p[name] } } };
  }
  if (name === 'colour') {
    const duo = product('B01');
    const colours = product('W02').options.find(group => group.id === 'colour')?.values ?? [];
    const values = colours.filter(value => value.id === 'charcoal' || value.id === 'navy');
    if (values.length !== 2) throw new Error('Thermal Duo needs both winter catalogue colours');
    const payload = { id: 'second_top_colour', label: 'Second top colour', required: false, values };
    duo.options.push(payload);
    return { variant, landing: duo.id, patch: { id: 'scenario_colour', type: 'add_option_group', productId: duo.id, payload } };
  }
  const crew = product('W07');
  if (name === 'bundle') {
    const johns = product('W05');
    const items = [{ productId: johns.id, quantity: 1 }, { productId: crew.id, quantity: 2 }];
    const retailCents = Math.round(johns.price * 100) + 2 * Math.round(crew.price * 100);
    const price = Math.max(6500, minimumSetPrice(retailCents, 'b05', rules)) / 100;
    const payload = { id: 'b05', name: johns.name + ' and Crew Socks Set', description: 'One ' + johns.name + ' and two pairs of ' + crew.name + '.', items, price };
    const bundle: Product = { id: payload.id, name: payload.name, description: payload.description,
      price, category: 'Bundles & Sets', faq: [], options: [], facts: { sku: 'B05' }, bundle: { items } };
    variant.products.push(bundle);
    return { variant, landing: johns.id, mix: dealsMix, patch: { id: 'scenario_bundle', productId: null, type: 'add_bundle', payload } };
  }
  const bundle = product('B02'), ankle = product('W06');
  const items = bundle.bundle?.items;
  if (!items?.some(i => i.productId === ankle.id)) throw new Error('B02 is missing the ankle-sock component');
  // Keep the listed set price when the substituted contents still meet the seller's floor and discount limit.
  const retailCents = items.reduce((sum, i) => sum +
    Math.round(100 * (i.productId === ankle.id ? crew : product(i.productId)).price) * i.quantity, 0);
  const surcharge = Math.max(0, minimumSetPrice(retailCents, bundle.id, rules) - Math.round(100 * bundle.price)) / 100;
  const payload = { id: 'swap_' + ankle.id, label: 'Sock choice', required: false,
    values: [{ id: crew.id, label: crew.name, surcharge }] };
  bundle.options.push(payload);
  return { variant, landing: product('W04').id, mix: dealsMix, patch: { id: 'scenario_swap', type: 'add_option_group', productId: bundle.id, payload } };
}
