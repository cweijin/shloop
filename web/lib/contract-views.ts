import type * as Contract from '@contracts/index';
import { bundleLines } from './experiment-display';
import type { ArmMetrics, Comparison, Experiment, Patch, Proposal, StoreView, TopicGroup } from './types';

export function storeView(view: Contract.StoreView): StoreView {
  return {
    ...view,
    products: view.products.map((product) => ({
      id: product.id,
      name: product.name,
      category: product.category,
      base_price: product.price,
      page: {
        title: product.name,
        description: product.description,
        option_groups: product.options.map((group) => ({
          name: group.label,
          options: group.values.map((v) => v.label),
        })),
        faq: product.faq.map(({ q, a }) => ({ question: q, answer: a })),
      },
      components: product.bundle?.items.map((item) => item.productId),
    })),
  };
}

export function patchView(patch: Contract.Patch): Patch {
  return {
    id: patch.id,
    type: patch.type,
    target: patch.productId ?? 'store',
    payload: { ...patch.payload },
    sourceRefs: [],
  };
}

function changeText(patch: Contract.Patch) {
  switch (patch.type) {
    case 'update_content':
      return 'Change ' + patch.payload.field + ' to “' + patch.payload.value + '”';
    case 'add_faq':
      return patch.payload.q + ' — ' + patch.payload.a;
    case 'add_option_group':
      return patch.payload.label + ' · ' + patch.payload.values.map((v) => v.label).join(', ');
    case 'add_bundle':
      return 'Add ' + patch.payload.name;
  }
}
const topicKey = (id: string | null, topic: string) => (id ?? 'store') + '-' + topic;

export function topicView(row: Contract.TopicCount): TopicGroup {
  return {
    id: topicKey(row.productId, row.topic),
    productId: row.productId ?? 'store',
    topic: row.topic,
    count: row.customers,
    examples: row.examples,
  };
}

export function proposalView(row: Contract.Proposal): Proposal {
  return {
    id: row.id,
    triggerId: topicKey(row.trigger.productId, row.trigger.topic),
    topic: row.trigger.topic,
    productId: row.trigger.productId ?? 'store',
    // Earlier journals could append an eligibility message to the saved hypothesis.
    hypothesis: row.hypothesis.replace(/\s*Waiting for completed baseline sessions on the target products\.$/, '').trimEnd(),
    patches: row.patches.map(patchView),
    buyerCount: row.trigger.customers,
    rootCause: row.diagnosis.rootCause,
    attempt: row.attempt,
    createdAt: row.createdAt,
    change: row.patches.map(changeText).join(' · '),
    evidence: row.diagnosis.evidence.map((item) => item.quote),
  };
}

function armView(row: Contract.ArmMetrics): ArmMetrics {
  return { ...row, asks: row.askers };
}

export function comparisonView(comparison: Contract.Comparison | null): Comparison | null {
  return comparison && {
    ...comparison,
    a: armView(comparison.a),
    b: armView(comparison.b),
  };
}

export function experimentView(row: Contract.Experiment): Experiment {
  const result = comparisonView(row.comparison);
  return {
    ...row,
    result,
    proposal: proposalView(row.proposal),
    targetPerArm: row.target,
    buyersPerArm: result ? { A: result.a.buyers, B: result.b.buyers } : null,
  };
}

export function runningComparison(events: Contract.ShopEvent[], kind: Contract.TestKind): Comparison | null {
  if (!events.length) return null;
  function measure(arm: Contract.Arm): ArmMetrics {
    const rows = events.filter((e) => e.arm === arm);
    const sessions = new Set(rows.map((e) => e.sessionId)).size;
    const sales = rows.filter((e) => e.type === 'buy');
    const buyers = new Set(sales.map((e) => e.sessionId)).size;
    const asks = new Set(rows.filter((e) => e.type === 'ask').map((e) => e.sessionId)).size;
    const revenue = sales.reduce((sen, e) => sen + Math.round(e.value * 100), 0) / 100;
    return {
      arm,
      sessions,
      buyers,
      asks,
      revenue,
      cvr: sessions ? buyers / sessions : 0,
      questionRate: sessions ? asks / sessions : 0,
    };
  }
  const a = measure('A'),
    b = measure('B');
  const metric = kind === 'clarity' ? 'questionRate' : 'cvr';
  const lift = a[metric] && b.sessions ? (b[metric] - a[metric]) / a[metric] : null;
  return { a, b, metric, lift, pValue: null };
}

export function variantLines(view: Contract.StoreView, patches: Contract.Patch[]): string[] {
  return patches.flatMap((patch) => {
    const id = patch.type === 'add_bundle' ? patch.payload.id : patch.productId;
    const product = view.products.find((p) => p.id === id);
    if (!product) return patch.type === 'add_bundle' ? ['Current page, no bundle'] : [];
    switch (patch.type) {
      case 'update_content':
        return [product[patch.payload.field]];
      case 'add_faq':
        return product.faq.map((f) => f.q + ' — ' + f.a);
      case 'add_option_group':
        return product.options.map((g) => g.label + ' · ' + g.values.map((v) => v.label).join(', '));
      case 'add_bundle':
        return [product.name, ...bundleLines(product.bundle?.items ?? [], product.price, view.products)];
    }
  });
}
