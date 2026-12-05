import type { Patch, ShopEvent, StoreView } from '../../contracts/index.js';

export function testTargets(patches: Patch[]): string[] {
  return [...new Set(patches.map(patch => patch.type === 'add_bundle' ? patch.payload.id : patch.productId ?? '*'))];
}

export function overlap(a: string[], b: string[]): boolean {
  return a.includes('*') || b.includes('*') || a.some(id => b.includes(id));
}

export function audience(targets: string[], ...views: StoreView[]): Set<string> {
  const products = new Set(targets);
  for (const p of views.flatMap(view => view.products)) {
    if (targets.includes(p.id)) for (const item of p.bundle?.items ?? []) products.add(item.productId);
  }
  return products;
}

// A component page can generate a question about the tested offer in either arm,
// including control where the new bundle does not exist yet.
export function offerQuestionScope(events: ShopEvent[], targets: string[], products: ReadonlySet<string>) {
  if (targets.includes('*') || products.size === targets.length) return { events, targets };
  const targetPages = new Set(targets);
  return {
    targets: [...products],
    events: events.map(e => {
      if (e.type !== 'ask' || e.productId === null || !products.has(e.productId) || targetPages.has(e.productId)) return e;
      // Ordinary tracking can omit the reason. Count unclassified component questions
      // conservatively so missing metadata cannot hide an increase in enquiries.
      const reason = e.reason?.trim();
      return !reason || reason.startsWith('unclear:bundle_') ? e : { ...e, productId: null };
    }),
  };
}
