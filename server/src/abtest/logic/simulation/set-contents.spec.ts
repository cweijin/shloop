import { expect, it } from 'vitest';
import type { Product } from '../../../contracts/index.js';
import { drawShopper, shopperRandom } from './demand.js';
import { isNeedId, question } from './needs.js';
import { answersContents, contentsNeed, contentsOf, type ContentsNeed } from './set-contents.js';

const item = (name: string, id: string): Product => ({ id, name, description: '', price: 10,
  category: 'gear', options: [], faq: [], facts: {} });
const hat = item('Hat (L)', 'hat'), gloves = item('Gloves', 'gloves'), jacket = item('Fleece Jacket', 'jacket');
const set: Product = { ...item('Winter Set', 'set'), facts: { care: 'Hand wash' },
  bundle: { items: [{ productId: 'hat', quantity: 1 }, { productId: 'gloves', quantity: 2 }] } };
const catalog = [hat, gloves, jacket, set];
const contents = contentsOf(set, catalog);
const need = (item: string): ContentsNeed => ({ kind: 'set_contents', item, contents });
const complete = 'Winter Set — 2 × Gloves + 1 × Hat (L)';

it('seeds both included and excluded catalog items without using the page wording or agent data', () => {
  const needs = new Set<string>();
  for (let i = 0; i < 100; i++) {
    const draw = (landing: Product) => drawShopper(catalog, landing, shopperRandom(42, i));
    const shopper = draw(set);
    expect(draw({ ...set, name: complete, description: 'Treatment' })).toEqual(shopper);
    needs.add(typeof shopper.need === 'string' ? shopper.need : shopper.need!.item);
    if (typeof shopper.need !== 'object') continue;
    expect(isNeedId(shopper.need)).toBe(true);
    expect(question(shopper.need, set.name, .5)).toContain(shopper.need.item);
  }
  expect(needs).toEqual(new Set(['care', hat.name, gloves.name, jacket.name]));
  expect(isNeedId({ kind: 'set_contents', item: 'Hat' })).toBe(false);
});

it('requires visible evidence consistent with the component list for both inclusion and exclusion', () => {
  for (const queried of [hat, jacket]) {
    expect(answersContents(set.name, 'Winter essentials.', need(queried.name))).toBe(false);
    expect(answersContents(complete, '', need(queried.name))).toBe(true);
    expect(answersContents('Winter Set — Gloves + Hat (L)', '', need(queried.name))).toBe(true);
    expect(answersContents('Winter Set — 3 × Gloves + 1 × Hat (L)', '', need(queried.name))).toBe(false);
    expect(answersContents(complete + ' + 1 × Fleece Jacket', '', need(queried.name))).toBe(false);
  }
  expect(answersContents('1 × Hat (L)', '', need(hat.name))).toBe(true);
  expect(answersContents('1 × Hat (L)', '', need(jacket.name))).toBe(false);
  expect(answersContents('1 × Gloves', '', need(gloves.name))).toBe(false);
  expect(answersContents('Winter Set includes Hat (L)', '', need(hat.name))).toBe(true);
  expect(answersContents(complete, 'Hat (L) sold separately.', need(hat.name))).toBe(false);
  expect(answersContents(set.name, 'Fleece Jacket sold separately.', need(jacket.name))).toBe(true);
  expect(answersContents(complete, 'Includes Fleece Jacket.', need(jacket.name))).toBe(false);
  expect(answersContents('Wear with 2 × Gloves + 1 × Hat (L)', '', need(hat.name))).toBe(false);
  expect(answersContents('Fleece Jacket Winter Set', '', need(jacket.name))).toBe(false);
});

it('accepts a catalog-backed sold-separately family for a specific jacket and rejects an unrelated family', () => {
  const bundle = { ...set, facts: { contents: 'Packed with two winter items. Jacket sold separately.' } };
  const asked = contentsNeed(bundle, jacket.name, contents);
  expect(answersContents('Winter Set — Jacket sold separately', '', asked)).toBe(true);
  expect(answersContents('Winter Set — Socks sold separately', '', asked)).toBe(false);
  expect(answersContents(complete, 'Includes jacket.', asked)).toBe(false);
  expect(answersContents('Winter Set — Jacket sold separately', '', need(jacket.name))).toBe(false);
  expect(answersContents(set.name, '', asked)).toBe(false);
});
