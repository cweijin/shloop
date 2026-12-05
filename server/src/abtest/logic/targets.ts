import type { Patch, StoreView } from '../../contracts/index.js';

export function testTargets(patches: Patch[]): string[] {
  return [...new Set(patches.map(patch => patch.type === 'add_bundle' ? patch.payload.id : patch.productId ?? '*'))];
}

export function overlap(a: string[], b: string[]): boolean {
  return a.includes('*') || b.includes('*') || a.some(id => b.includes(id));
}

export function audience(targets: string[], view: StoreView): Set<string> {
  const products = new Set(targets);
  for (const p of view.products) {
    if (targets.includes(p.id)) for (const item of p.bundle?.items ?? []) products.add(item.productId);
  }
  return products;
}
