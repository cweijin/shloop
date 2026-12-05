import type { OptionGroup } from '../../contracts/index.js';

// A swap replaces one whole component line with a different catalog product.
export function bundleSwap(group: OptionGroup, catalog: { has(id: string): boolean }) {
  if (!group.id.startsWith('swap_')) return;
  const source = group.id.slice('swap_'.length);
  return { source, choices: group.values.filter(value => value.id !== source && catalog.has(value.id)) };
}
