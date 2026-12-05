import { describe, expect, it } from 'vitest';
import type { Patch } from '../../contracts/index.js';
import { fixtures } from '../../contracts/fixture-data.js';
import { applyPatches } from './apply-patches.js';

const id = fixtures.view.products[0].id;

describe('store previews', () => {
  it('applies every patch type in order without mutating the catalog or patch inputs', () => {
    const patches: Patch[] = [
      { id: 'name', productId: id, type: 'update_content', payload: { field: 'name', value: 'Thermal Crew' } },
      {
        id: 'description',
        productId: id,
        type: 'update_content',
        payload: { field: 'description', value: 'Soft lining' },
      },
      { id: 'faq', productId: id, type: 'add_faq', payload: { id: 'fit', q: 'Fit?', a: 'Snug.' } },
      {
        id: 'options',
        productId: id,
        type: 'add_option_group',
        payload: {
          id: 'colour',
          label: 'Colour',
          required: true,
          values: [{ id: 'grey', label: 'Grey', surcharge: 0 }],
        },
      },
      {
        id: 'bundle',
        productId: null,
        type: 'add_bundle',
        payload: {
          id: 'duo',
          name: 'Duo',
          description: 'Two tops',
          items: [{ productId: id, quantity: 2 }],
          price: 150,
        },
      },
    ];
    const original = structuredClone(fixtures.view);
    const next = applyPatches(fixtures.view, patches, 'preview');
    expect(next.versionId).toBe('preview');
    expect(next.products[0]).toMatchObject({
      name: 'Thermal Crew',
      description: 'Soft lining',
      faq: [patches[2].payload],
      options: [patches[3].payload],
    });
    expect(next.products.at(-1)).toMatchObject({
      id: 'duo',
      price: 150,
      bundle: { items: [{ productId: id, quantity: 2 }] },
    });
    next.products[0].faq[0].a = 'Changed in the preview';
    expect(patches[2].payload).toHaveProperty('a', 'Snug.');
    expect(fixtures.view).toEqual(original);
  });

  it('rejects an unknown product and disallows fields outside the content contract', () => {
    const change: Patch = {
      id: 'edit',
      productId: 'absent',
      type: 'update_content',
      payload: { field: 'name', value: 'New' },
    };
    expect(() => applyPatches(fixtures.view, [change], 'preview')).toThrow('Unknown product');
    expect(() =>
      applyPatches(
        fixtures.view,
        [{ ...change, productId: id, payload: { field: 'price', value: '0' } } as unknown as Patch],
        'preview',
      ),
    ).toThrow('Invalid content');
  });
});
