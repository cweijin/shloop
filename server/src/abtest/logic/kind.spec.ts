import { expect, it } from 'vitest';
import type { Patch } from '../../contracts/index.js';
import { fixtures } from '../../contracts/fixture-data.js';
import { testKind } from './kind.js';

it('chooses clarity for content patches and conversion for any offer patch', () => {
  const content = fixtures.proposal.proposal.patches;
  const faq: Patch = { type: 'add_faq', id: 'faq', productId: 'hat', payload: { id: 'entry', q: 'Size?', a: 'M' } };
  const option: Patch = { type: 'add_option_group', id: 'option', productId: 'hat',
    payload: { id: 'size', required: false, label: 'Size', values: [] } };
  const bundle: Patch = { type: 'add_bundle', id: 'offer', productId: null,
    payload: { id: 'bundle', name: 'Winter', description: '', items: [], price: 10 } };
  expect(testKind([...content, faq])).toBe('clarity');
  expect(testKind([option])).toBe('conversion');
  expect(testKind([bundle, faq])).toBe('conversion');
});
