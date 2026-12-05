import type { Patch, Product, Proposal, ShopEvent, StoreView } from '../../contracts/index.js';
import { matchingDetails, matchingPolicy, requestedBundleItems } from './grounding.js';
import { requestedSecondTopColours } from './swap-intent.js';

export interface Baseline {
  sessions: number;
  askers: number;
  buyers: number;
}

export interface Measurement extends Baseline {
  targets: string[];
  kind: 'clarity' | 'conversion';
  perArm: number;
  covered: number;
  questions: number;
  baselineRate: number | null;
  predictedRate: number | null;
  z: number;
  measurable: boolean;
  hypothesis: string;
}

export function baseline(events: readonly ShopEvent[], targets: readonly string[]): Baseline {
  const wanted = new Set(targets);
  const sessions = new Map<string, { landing: string | null; seen: boolean; asked: boolean; bought: boolean; finished: boolean }>();
  for (const event of events) {
    if (event.experimentId != null) continue;
    const row = sessions.get(event.sessionId) ?? { landing: null, seen: false, asked: false, bought: false, finished: false };
    const target = event.productId !== null && wanted.has(event.productId);
    if (event.type === 'view' && row.landing === null) row.landing = event.productId;
    row.seen ||= target;
    row.asked ||= target && event.type === 'ask' && !event.reason?.startsWith('unclear:bundle_');
    row.bought ||= event.type === 'buy';
    row.finished ||= event.type === 'buy' || event.type === 'leave';
    sessions.set(event.sessionId, row);
  }
  const result = { sessions: 0, askers: 0, buyers: 0 };
  for (const row of sessions.values()) {
    if (!row.finished || !(row.landing ? wanted.has(row.landing) : row.seen)) continue;
    result.sessions++;
    if (row.asked) result.askers++;
    if (row.bought) result.buyers++;
  }
  return result;
}

export function forecast(counts: Baseline, targets: string[], kind: Measurement['kind'], covered: number,
  questions: number, perArm: number): Measurement {
  if (!Number.isSafeInteger(perArm) || perArm < 1 || !Number.isSafeInteger(questions) ||
      !Number.isSafeInteger(covered) || covered < 0 || covered > questions) throw new RangeError('Invalid measurement counts or target');
  const share = questions ? covered / questions : 0;
  const a = counts.sessions ? (kind === 'clarity' ? counts.askers : counts.buyers) / counts.sessions : null;
  const b = a === null ? null : kind === 'clarity' ? a * (1 - share) : a + (1 - a) * share;
  const pooled = ((a ?? 0) + (b ?? 0)) / 2;
  const se = Math.sqrt(2 * pooled * (1 - pooled) / perArm);
  const z = a !== null && b !== null && se > 0 ? Math.abs(b - a) / se : 0;
  const pct = (value: number) => Number((100 * value).toFixed(2)) + '%';
  const metric = kind === 'clarity' ? 'question rate' : 'buy rate';
  const hypothesis = a === null || b === null ? 'Waiting for completed baseline sessions on the target products.'
    : metric + ' ' + pct(a) + ' → ' + (kind === 'clarity' ? '≤ ' : '≥ ') + pct(b) + ' at ' + perArm + ' shoppers per arm.';
  return { ...counts, targets, kind, covered, questions, perArm, baselineRate: a, predictedRate: b, z, measurable: z >= 2.24, hypothesis };
}

function explains(patch: Patch, question: string, product: Product | undefined, store: StoreView): boolean {
  if (patch.type === 'add_bundle') {
    const requested = requestedBundleItems(product?.id ?? null, [question], store);
    return requested.length === patch.payload.items.length && requested.every(({ product: item, quantity }) =>
      patch.payload.items.some(line => line.productId === item.id && line.quantity === quantity));
  }
  if (patch.type === 'add_option_group') {
    return requestedSecondTopColours(question, patch.payload.values.map(x => x.id)).length > 0;
  }
  const answer = patch.type === 'add_faq' ? patch.payload.a : patch.payload.value;
  const before = patch.type === 'update_content' ? product?.[patch.payload.field] ?? '' : '';
  const added = before && answer.startsWith(before) ? answer.slice(before.length) : answer;
  if (product && matchingDetails(product, [question]).some(detail => added.includes(detail.text))) return true;
  const policy = matchingPolicy(store.policies, [question]);
  if (policy && added.includes(policy.text)) return true;
  return !!product?.bundle && patch.type === 'update_content' && patch.payload.field === 'name' &&
    /includ|inside|comes? (?:in|with)|term[a-z]*suk|part of|outfit|jacket|coat|puffer/i.test(question);
}

export function measureProposal(proposal: Proposal, store: StoreView, events: readonly ShopEvent[], perArm: number): Measurement {
  const product = store.products.find(p => p.id === proposal.trigger.productId);
  const targets = new Set<string>();
  for (const patch of proposal.patches) {
    if (patch.productId) targets.add(patch.productId);
    if (patch.type === 'add_bundle') for (const line of patch.payload.items) targets.add(line.productId);
  }
  const kind = proposal.patches.some(p => p.type === 'add_bundle' || p.type === 'add_option_group') ? 'conversion' : 'clarity';
  const evidenceById = new Map(proposal.diagnosis.evidence
    .filter(e => !('source' in e && e.source === 'test')).map(e => [e.messageId, e]));
  const evidence = [...evidenceById.values()];
  const covered = evidence.filter(e => proposal.patches.some(p => explains(p, e.quote, product, store))).length;
  return forecast(baseline(events, [...targets]), [...targets], kind, covered, evidence.length, perArm);
}
