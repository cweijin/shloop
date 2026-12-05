import { describe, expect, it } from 'vitest';
import type { Diagnosis, Rules, StoreView, Topic, Trigger } from '../../contracts/index.js';
import products from '../../../../data/packs/winter/products.json' with { type: 'json' };
import policies from '../../../../data/packs/winter/policies.json' with { type: 'json' };
import winterRules from '../../../../data/packs/winter/rules.json' with { type: 'json' };
import demoProducts from '../../../../data/packs/winter_demo/products.json' with { type: 'json' };
import demoMessages from '../../../../data/packs/winter_demo/messages.json' with { type: 'json' };
import demoPolicies from '../../../../data/packs/winter_demo/policies.json' with { type: 'json' };
import demoRules from '../../../../data/packs/winter_demo/rules.json' with { type: 'json' };
import { fixtures } from '../../contracts/fixture-data.js';
import { requestedSecondTopColours } from './swap-intent.js';
import { groundedCandidates, proposeFromTemplate } from './propose.js';

const store: StoreView = { ...fixtures.view, products: products.map(p => ({ ...p,
  facts: Object.fromEntries(Object.entries(p.facts).filter((entry): entry is [string, string] => typeof entry[1] === 'string')),
})), policies };
const rules = winterRules as Rules;
const demo: StoreView = { ...store, policies: demoPolicies, products: demoProducts.map(p => ({ ...p,
  facts: Object.fromEntries(Object.entries(p.facts).filter((entry): entry is [string, string] => typeof entry[1] === 'string')),
})) };
function issue(topic: Topic, productId: string | null, quote: string): [Diagnosis, Trigger, StoreView] {
  const trigger: Trigger = { id: 't', topic, productId, customers: 5, messageIds: ['q'] };
  return [{ id: 'd', triggerId: 't', rootCause: 'Customer question', evidence: [{ messageId: 'q', quote }] }, trigger, store];
}

describe(proposeFromTemplate.name, () => {
  it('uses the requested catalog fact and offers another intervention after a losing edit', () => {
    const args = issue('product_description_misleading', 'thermal_top', 'How warm is this crew top?');
    const first = proposeFromTemplate(...args, 1, rules);
    expect(first.patches[0]).toMatchObject({ type: 'update_content', payload: { value: expect.stringContaining(store.products[0].facts.warmth) } });
    const second = proposeFromTemplate(...args, 2, rules, [first.patches]);
    expect(second.patches[0]).toMatchObject({ type: 'add_faq', payload: { a: store.products[0].facts.warmth } });
    expect(proposeFromTemplate(...args, 3, rules, [first.patches, second.patches]).patches).toEqual([]);
  });
  it('clarifies a bundle name using its actual component and quantity', () => {
    const args = issue('product_name_misleading', 'thermal_duo', 'Is a Duo one top or two?');
    expect(proposeFromTemplate(...args, 1, rules).patches[0]).toMatchObject({ type: 'update_content',
      payload: { field: 'name', value: 'Thermal Duo — 2 × Thermal Turtleneck' } });
  });
  it('uses the catalog care instructions for a tumble-drying question', () => {
    const args = issue('product_description_misleading', 'thermal_top', 'Can I tumble-dry this top?');
    expect(proposeFromTemplate(...args, 1, rules).patches[0]).toMatchObject({
      type: 'update_content', payload: { value: expect.stringContaining(store.products[0].facts.care) } });
  });
  it('offers the documented packing choice for the second top only, at zero surcharge', () => {
    const args = issue('bundle_swap', 'thermal_duo', 'Can the second turtleneck be navy?');
    expect(proposeFromTemplate(...args, 1, rules).patches[0]).toMatchObject({ type: 'add_option_group',
      payload: { id: 'second_top_colour', values: [{ id: 'charcoal', surcharge: 0 }, { id: 'navy', surcharge: 0 }] } });
  });
  it('resolves a specific destination separately from an open colour choice', () => {
    const colours = ['charcoal', 'navy'];
    expect(requestedSecondTopColours('Can I swap just the second turtleneck in the Duo from charcoal to navy?', colours)).toEqual(['navy']);
    expect(requestedSecondTopColours('Can the second be navy instead of charcoal?', colours)).toEqual(['navy']);
    expect(requestedSecondTopColours('Can I change just the second top colour without changing the RM89 price?', colours)).toEqual(colours);
  });
  it.each(['Can the first top be navy?', 'Can both tops be navy?', 'Can I change the second top colour to red?',
    'Can I swap the second top from charcoal to red?', 'Can the second top be red instead of navy?'])(
    'explains the packing policy without offering the unsupported request %s', quote => {
      const rows = groundedCandidates(...issue('bundle_swap', 'thermal_duo', quote), rules);
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.flat().every(row => row.type === 'update_content' || row.type === 'add_faq')).toBe(true);
    });
  it('prices the requested items using the merchant discount, to two decimals', () => {
    const args = issue('bundle_offer', 'thermal_top', 'Can the crew top and ankle socks be sold together?');
    const offers = groundedCandidates(...args, { ...rules, maxBundleDiscountPct: 12.34 });
    expect(offers).toHaveLength(1);
    const [first] = offers;
    expect(first[0]).toMatchObject({ type: 'add_bundle', payload: { price: 47.34, items: [
      { productId: 'ankle_socks', quantity: 1 }, { productId: 'thermal_top', quantity: 1 }] } });
    expect(groundedCandidates(...args, { ...rules, maxBundleDiscountPct: 12.35 })[0][0]).toMatchObject({ payload: { price: 47.34 } });
    expect(groundedCandidates(...issue('bundle_offer', 'thermal_top', 'Can I get a bundle?'), rules)).toEqual([]);
    const pair = issue('bundle_offer', 'thermal_top', 'Can I get the crew top and two pairs of ankle socks together?');
    expect(proposeFromTemplate(...pair, 1, rules).patches[0]).toMatchObject({ payload: { price: 55.2,
      items: [{ productId: 'ankle_socks', quantity: 2 }, { productId: 'thermal_top', quantity: 1 }] } });
  });
  const bundleQuestions = ['message_061_01', 'message_062_01', 'message_062_02', 'message_063_01',
    'message_064_01', 'message_065_01', 'message_066_01', 'message_067_01', 'message_071_01'];
  function demoOffers(quotes: string[]) {
    const [diagnosis, trigger] = issue('bundle_offer', 'thermal_long_johns', '');
    diagnosis.evidence = quotes.map((quote, i) => ({ messageId: 'e' + i, quote }));
    trigger.messageIds = diagnosis.evidence.map(e => e.messageId);
    return groundedCandidates(diagnosis, trigger, demo, demoRules as Rules);
  }
  const expectedBasket = { type: 'add_bundle', payload: { price: 66.4, items: [
    { productId: 'crew_socks', quantity: 2 }, { productId: 'thermal_long_johns', quantity: 1 }] } };
  it.each(bundleQuestions)('grounds the winter demo basket from buyer wording in %s', id => {
    const quote = demoMessages.find(m => m.id === id)!.text;
    expect(demoOffers([quote])).toMatchObject([[expectedBasket]]);
  });
  it('preserves the grouped quantities independently of evidence order', () => {
    const quotes = demoMessages.filter(m => bundleQuestions.includes(m.id)).map(m => m.text);
    expect(demoOffers(quotes)).toMatchObject([[expectedBasket]]);
    expect(demoOffers(quotes.reverse())).toMatchObject([[expectedBasket]]);
  });
  it('uses the stated quantities and excludes unrelated and explicitly declined items', () => {
    expect(demoOffers(['Three pairs of crew socks and one knit beanie, without the thermal long johns.']))
      .toMatchObject([[{ payload: { price: 64, items: [
        { productId: 'crew_socks', quantity: 3 }, { productId: 'knit_beanie', quantity: 1 }] } }]]);
    expect(demoOffers(['I want thermal long johns. Not looking for crew socks or fleece leggings.'])).toEqual([]);
  });
  it('offers the documented purchase option for the winter demo buyer who requests one navy top', () => {
    const quote = demoMessages.find(m => m.id === 'message_068_01')!.text;
    const [diagnosis, trigger] = issue('bundle_swap', 'thermal_duo', quote);
    expect(groundedCandidates(diagnosis, trigger, demo, demoRules as Rules)[0][0]).toMatchObject({
      type: 'add_option_group', productId: 'thermal_duo', payload: { id: 'second_top_colour', values: [
        { id: 'charcoal', surcharge: 0 }, { id: 'navy', surcharge: 0 }] } });
  });
  it('shows an approved store-wide policy on each page lacking its answer', () => {
    const args = issue('policy_misleading', null, 'Does delivery start after dispatch?');
    const delivery = policies.find(p => p.id === 'delivery')!;
    const page = { ...store.products[0], faq: [{ id: 'shipping', q: 'When?', a: delivery.text }] };
    const patches = proposeFromTemplate(args[0], args[1], { ...store, products: [page, ...store.products.slice(1)] }, 1, rules).patches;
    expect(patches).toHaveLength(store.products.length - 1);
    expect(patches.every(p => p.type === 'add_faq' && p.productId !== page.id && p.payload.a === delivery.text)).toBe(true);
    expect(groundedCandidates(...issue('policy_misleading', null, 'Can I have a refund?'), rules)).toEqual([]);
  });
  it('leaves ordinary messages and unsupported facts without a proposed intervention', () => {
    expect(groundedCandidates(...issue('none', 'thermal_top', 'Thanks'), rules)).toEqual([]);
    expect(groundedCandidates(...issue('product_description_misleading', 'thermal_top', 'Is it waterproof?'), rules)).toEqual([]);
  });
});
