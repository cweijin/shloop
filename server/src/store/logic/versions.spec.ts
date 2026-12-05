import { describe, expect, it } from 'vitest';
import type { Patch } from '../../contracts/index.js';
import { fixtures } from '../../contracts/fixture-data.js';
import { newVersion, viewAt } from './versions.js';

describe('catalog versions', () => {
  const base = fixtures.view;
  const patch = (field: 'name' | 'description', value: string): Patch => ({
    id: field,
    productId: base.products[0].id,
    type: 'update_content',
    payload: { field, value },
  });
  it('replays only ancestors when a new edit follows a rollback', () => {
    const first = newVersion(base.versionId, [patch('name', 'Crew top')], 'Name test won', '2026-12-05');
    const second = newVersion(
      first.id,
      [patch('description', 'Old branch')],
      'Description test won',
      '2026-12-05',
    );
    const fork = newVersion(first.id, [patch('name', 'Travel crew')], 'After rollback', '2026-12-05');
    const history = [first, second, fork];
    expect(fork.parentId).toBe(first.id);
    expect(viewAt(base, history, fork.id).products[0]).toMatchObject({
      name: 'Travel crew',
      description: base.products[0].description,
    });
    expect(viewAt(base, history, second.id).products[0]).toMatchObject({
      name: 'Crew top',
      description: 'Old branch',
    });
  });
  it('restores the original catalog and rejects missing ancestry', () => {
    expect(viewAt(base, [], base.versionId)).toEqual(base);
    expect(() => viewAt(base, [], 'missing')).toThrow();
  });
});
