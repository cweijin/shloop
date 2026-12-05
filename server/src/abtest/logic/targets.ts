import { isDeepStrictEqual } from 'node:util';
import type { BundleItem, OptionGroup, Patch, ShopEvent, StoreView } from '../../contracts/index.js';
import { bundleSwap } from './bundle-swap.js';

export function testTargets(patches: Patch[]): string[] {
  return [...new Set(patches.map(patch => patch.type === 'add_bundle' ? patch.payload.id : patch.productId ?? '*'))];
}

export function overlap(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  return a.has('*') || b.has('*') || [...a].some(id => b.has(id));
}

export function audience(targets: string[], control: StoreView, patches: Patch[]): Set<string> {
  const products = new Set(targets);
  const catalog = new Set(control.products.map(p => p.id));
  const bundles = new Map<string, { items: BundleItem[]; options: OptionGroup[] }>();
  for (const p of control.products) {
    if (products.has(p.id) && p.bundle) bundles.set(p.id, { items: p.bundle.items, options: [...p.options] });
  }
  for (const patch of patches) {
    if (patch.type === 'add_bundle') {
      catalog.add(patch.payload.id);
      bundles.set(patch.payload.id, { items: patch.payload.items, options: [] });
    } else if (patch.type === 'add_option_group') {
      bundles.get(patch.productId)?.options.push(patch.payload);
    }
  }
  for (const { items, options } of bundles.values()) {
    const components = new Set(items.map(item => item.productId));
    for (const group of options) {
      const swap = bundleSwap(group, catalog);
      if (!swap || !components.has(swap.source)) continue;
      for (const choice of swap.choices) components.add(choice.id);
    }
    for (const id of components) products.add(id);
  }
  return products;
}

export function testedPagesChanged(before: StoreView, after: StoreView, previous: ReadonlySet<string>, current: ReadonlySet<string>) {
  if (!isDeepStrictEqual(previous, current)) return true;
  const pages = (view: StoreView) => view.products.filter(p => current.has('*') || current.has(p.id));
  return !isDeepStrictEqual(pages(before), pages(after));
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
      return !reason || reason === 'unclear:option_add' || reason.startsWith('unclear:bundle_') ? e : { ...e, productId: null };
    }),
  };
}
