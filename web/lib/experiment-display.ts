import type { Experiment, Patch, Product, StoreVersion } from './types';
import { experimentStatus } from './experiment-status';
import { productId, productName, rm } from './format';

export function bundleLines(items: { productId: string; quantity: number }[], price: unknown,
  catalog: { id: string; name: string; price: number }[]) {
  const contents = items.map(item => ({ ...item, product: catalog.find(p => p.id === item.productId) }));
  const lines = contents.map(i => i.quantity + ' × ' + (i.product?.name ?? i.productId));
  if (typeof price !== 'number') return lines;
  lines.push('Bundle price · ' + rm(price));
  if (contents.length && contents.every(i => i.product)) {
    const total = contents.reduce((sum, i) => sum + Math.round(i.product!.price * 100) * i.quantity, 0);
    const saved = total - Math.round(price * 100);
    lines.push('Bought separately · ' + rm(total / 100));
    if (saved > 0) lines.push('Save ' + rm(saved / 100) + ' with the bundle');
  }
  return lines;
}

export function changeType(patch: Patch): string {
  switch (patch.type) {
    case 'update_content': return patch.payload.field === 'name' || typeof patch.payload.title === 'string' ? 'Name change' : 'Description change';
    case 'add_option_group': return 'New option';
    case 'add_bundle': return 'Bundle offer';
    case 'add_faq': return 'FAQ addition';
  }
}

export function testType(patches: Patch[]) {
  return [...new Set(patches.map(changeType))].join(' + ') || 'Page change';
}

export function experimentName(test: Experiment, products: Product[]) {
  const bundle = test.proposal.patches.find(p => p.type === 'add_bundle');
  if (typeof bundle?.payload.name === 'string') return bundle.payload.name;
  return productName(test.controlProducts ?? products, productId(test.proposal));
}

export function variantLabel(arm: 'A' | 'B', status?: Experiment['status'], live?: boolean) {
  if (arm === 'A') return 'Original';
  if (status === 'promoted') return live === true ? 'Now live' : 'Promoted';
  return 'Proposed change';
}

function pageWording(patch: Patch): [string, string][] {
  const v = patch.payload;
  // FAQ rows, option groups and bundles are additive. Only name or description can be overwritten.
  const product = patch.type === 'add_bundle' ? v.id : patch.target.replace(/^product:/, '');
  if (typeof product !== 'string' || (patch.type !== 'add_bundle' && patch.type !== 'update_content')) return [];
  const name = v.field === 'name' ? v.value : v.name ?? v.title;
  const description = v.field === 'description' ? v.value : v.description;
  const result: [string, string][] = [];
  if (typeof name === 'string') result.push([JSON.stringify([product, 'name']), name]);
  if (typeof description === 'string') result.push([JSON.stringify([product, 'description']), description]);
  return result;
}

export function promotionIsLive(testId: string, versions: StoreVersion[] | undefined, head?: string) {
  if (!versions || !head) return false;
  const byId = new Map(versions.map(v => [v.id, v]));
  const seen = new Set<string>();
  const latest = new Map<string, string>();
  let version = byId.get(head);
  while (version && !seen.has(version.id)) {
    const writes = version.patches.flatMap(pageWording);
    if (version.experimentId === testId || version.reason === 'experiment ' + testId + ' promoted') {
      return [...new Map(writes)].every(([field, value]) => !latest.has(field) || latest.get(field) === value);
    }
    // Traverse backwards so a later write that restored the winning wording takes precedence.
    for (const [field, value] of writes.reverse()) if (!latest.has(field)) latest.set(field, value);
    seen.add(version.id);
    version = version.parentId ? byId.get(version.parentId) : undefined;
  }
  return false;
}

const rate = (n: number) => Number((n * 100).toFixed(1)) + '%';
const pText = (p: number) => p < 0.001 ? 'p < 0.001' : 'p = ' + Number(p.toPrecision(3));

export function decisionSummary(test: Experiment): string {
  if (test.status === 'model_failed') {
    const cause = test.modelFailure?.errorClass?.replaceAll('_', ' ');
    return 'The model could not complete the page check' + (cause ? ' (' + cause + ')' : '') +
      '. The original stays live. The agent does not automatically retry this stopped test.';
  }
  const summary = experimentStatus(test.status);
  if (summary.phase === 'unknown') return 'The server reported an unrecognized test status. No outcome can be confirmed.';
  if (test.status === 'queued') return 'Waiting for the test to start.';
  const result = test.result;
  if (!result) return test.decision?.reasons.join(' ') || (summary.phase === 'finished'
    ? 'The test ended without recorded metrics.' : 'Waiting for A/B analytics.');
  const question = result.metric.toLowerCase().includes('question');
  const field = question ? 'questionRate' : 'cvr';
  const a = result.primary?.a ?? result.a[field], b = result.primary?.b ?? result.b[field];
  const p = result.primary ? result.primary.pValue : result.pValue;
  const label = b === a ? (question ? 'The same share of shoppers asked' : 'The same share of shoppers bought')
    : (b < a ? 'Fewer' : 'More') + (question ? ' shoppers needed to ask' : ' shoppers bought');
  const lines = [label + ' · ' + rate(a) + ' → ' + rate(b) + (p == null ? '' : ' (' + pText(p) + ')') + '.'];
  const look = test.evaluations?.at(-1);
  if (look && look.look > 1) lines.push('Second evaluation with ' +
    (result.a.sessions === result.b.sessions ? result.a.sessions + ' shoppers per version'
      : result.a.sessions + ' shoppers on A and ' + result.b.sessions + ' on B') + '.');
  if (look && test.decision?.outcome === 'hold' && p != null && p >= look.alpha) {
    lines.push('The difference did not meet this evaluation’s threshold of p < ' + look.alpha + '.');
  } else if (test.decision?.outcome === 'hold') {
    if (test.decision.reasons.some(r => r.includes('disagree on the direction'))) {
      lines.push('The matched pairs and the full group favored different versions.');
    } else if (p === null || test.decision.reasons.some(r => r.includes('incomplete'))) {
      lines.push('There was too little evidence to choose a winner.');
    }
  }
  if (test.decision?.outcome === 'demote') {
    const reasons = test.decision.reasons.join(' ');
    const limits = [['revenuePerSession', 'revenue per shopper'], ['cvr', 'purchase rate'], ['questionRate', 'question rate']]
      .filter(([key]) => reasons.includes(key + ' guardrail breached')).map(([, name]) => name);
    if (limits.length) lines.push('The seller’s limit on ' + limits.join(' and ') + ' kept the original in place.');
  }
  return lines.join(' ');
}
