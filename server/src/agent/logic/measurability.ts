import type { Patch, Product, Proposal, ShopEvent, StoreView } from '../../contracts/index.js';
import { bundleContents, excludedItemNote, matchingDetails, matchingPolicy, requestedBundleItems, words, type FacetQuote } from './grounding.js';
import { requestedSecondTopColours } from './swap-intent.js';

export interface Baseline {
  sessions: number;
  askers: number;
  buyers: number;
  contentsAskers?: number;
  uncoveredAskers?: number;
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
  questionScope?: 'all' | 'set_contents';
  answerableNeeds?: string[];
}

function asksAboutContents(text: string): boolean {
  if (/\b(?:shipping|delivery|tax(?:es)?|discount|warranty|size (?:chart|guide)|care instructions?)\b/i.test(text)) return false;
  return /\b(?:contents|includes?|included|inside|termasuk|sold separately)\b/i.test(text) ||
    /\b(?:what(?:'s| is)? in|part of|comes? in|comes? with) (?:this |that |the |my |a )?(?:set|bundle|kit|pack|bag|box)\b/i.test(text) ||
    /\b(?:set|bundle|kit|pack|bag|box)\b.{0,50}\b(?:contains?|comes? with)\b|\bwhat (?:items? |pieces? )?(?:come|comes) (?:with|in)\b|\bpaying for .+ twice\b/i.test(text);
}

function contentsAsk(event: ShopEvent, taggedAsks?: ReadonlySet<string>): boolean {
  const reason = event.reason?.trim().toLowerCase();
  if (/^(?:unclear:)?(?:(?:set|bundle|kit|pack)[_: -])?(?:contents|included_items)$/.test(reason ?? '')) return true;
  if (reason === 'unclear:bundle_price' || reason === 'unclear:bundle_swap') return false;
  return taggedAsks?.has(event.id) === true || (!!event.text && asksAboutContents(event.text));
}

export function baseline(events: readonly ShopEvent[], targets: readonly string[], scope: Measurement['questionScope'] = 'all',
  answerableNeeds?: readonly string[], taggedAsks?: ReadonlySet<string>): Baseline {
  const wanted = new Set(targets);
  const sessions = new Map<string, { landing: string | null; seen: boolean; asked: boolean; contents: boolean; uncovered: boolean; bought: boolean; finished: boolean }>();
  for (const event of events) {
    if (event.experimentId != null) continue;
    const row = sessions.get(event.sessionId) ?? { landing: null, seen: false, asked: false, contents: false, uncovered: false, bought: false, finished: false };
    const target = event.productId !== null && wanted.has(event.productId);
    if (event.type === 'view' && row.landing === null) row.landing = event.productId;
    row.seen ||= target;
    if (target && event.type === 'ask') {
      // A session that still has any known unanswered clarity need remains an asker after this edit.
      const need = event.reason?.match(/^unclear:(size|material|warmth|care|ingredients|lead_time)$/)?.[1];
      if (need && answerableNeeds && !answerableNeeds.includes(need)) row.uncovered = true;
      row.contents ||= scope === 'set_contents' && contentsAsk(event, taggedAsks);
      row.asked ||= row.contents || !event.reason?.startsWith('unclear:bundle_');
    }
    row.bought ||= event.type === 'buy';
    row.finished ||= event.type === 'buy' || event.type === 'leave';
    sessions.set(event.sessionId, row);
  }
  const result: Baseline = { sessions: 0, askers: 0, buyers: 0 };
  if (answerableNeeds) result.uncoveredAskers = 0;
  if (scope === 'set_contents') result.contentsAskers = 0;
  for (const row of sessions.values()) {
    if (!row.finished || !(row.landing ? wanted.has(row.landing) : row.seen)) continue;
    result.sessions++;
    if (row.asked) result.askers++;
    if (row.contents && result.contentsAskers !== undefined) result.contentsAskers++;
    if (row.uncovered && result.uncoveredAskers !== undefined) result.uncoveredAskers++;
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
  const contents = kind === 'clarity' && counts.contentsAskers !== undefined;
  // Buyer quotes establish what the proposed edit explains. Completed independent visits cap the rate it can change.
  let b = a === null ? null : kind === 'clarity' ? a * (1 - share) : a + (1 - a) * share;
  if (kind === 'clarity' && counts.contentsAskers !== undefined && a !== null && b !== null) {
    b = Math.max(b, a - counts.contentsAskers / counts.sessions);
  }
  if (kind === 'clarity' && b !== null && counts.uncoveredAskers !== undefined) b = Math.max(b, counts.uncoveredAskers / counts.sessions);
  const pooled = ((a ?? 0) + (b ?? 0)) / 2;
  const se = Math.sqrt(2 * pooled * (1 - pooled) / perArm);
  const z = a !== null && b !== null && se > 0 ? Math.abs(b - a) / se : 0;
  const pct = (value: number) => Number((100 * value).toFixed(2)) + '%';
  const metric = kind === 'clarity' ? 'question rate' : 'buy rate';
  const hypothesis = a === null || b === null ? 'Waiting for completed baseline sessions on the target products.'
    : metric + ' ' + pct(a) + ' → ' + (kind === 'clarity' ? '≤ ' : '≥ ') + pct(b) + ' at ' + perArm + ' shoppers per arm.';
  return { ...counts, targets, kind, covered, questions, perArm, baselineRate: a, predictedRate: b, z, measurable: z >= 2.24,
    hypothesis, questionScope: contents ? 'set_contents' : 'all' };
}

function onlyAddsContents(patch: Patch, store: StoreView): boolean {
  if (patch.type !== 'update_content' && patch.type !== 'add_faq') return false;
  const product = store.products.find(p => p.id === patch.productId);
  if (!product?.bundle) return false;
  const before = patch.type === 'update_content' ? product[patch.payload.field] : '';
  const after = patch.type === 'update_content' ? patch.payload.value : patch.payload.a;
  const addition = words(after.startsWith(before) ? after.slice(before.length) : after).join(' ');
  return !!addition && [bundleContents(product, store), product.facts.contents, excludedItemNote(product)]
    .some(contents => contents && words(contents).join(' ') === addition);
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

export function measureProposal(proposal: Proposal, store: StoreView, events: readonly ShopEvent[], perArm: number,
  taggedAsks?: ReadonlySet<string>): Measurement {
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
  const contentsOnly = proposal.patches.length > 0 && proposal.patches.every(p => onlyAddsContents(p, store));
  // Credit a multi-part buyer question only when the new intervention supplies every mapped fact.
  const covered = evidence.filter((e: FacetQuote) => {
    if (product && proposal.trigger.topic === 'product_description_misleading') {
      const keys = e.factKeys ?? matchingDetails(product, [e.quote]).map(d => d.key);
      if (!keys.length) return false;
      return keys.every(key => Object.hasOwn(product.facts, key) && !!product.facts[key]?.trim() && proposal.patches.some(p => {
        if (p.productId !== product.id) return false;
        if (p.type === 'add_faq') return p.payload.a.includes(product.facts[key]);
        if (p.type !== 'update_content') return false;
        const added = p.payload.value.replace(product[p.payload.field], '');
        return added.includes(product.facts[key]);
      }));
    }
    return (contentsOnly && asksAboutContents(e.quote)) ||
      proposal.patches.some(p => explains(p, e.quote, product, store));
  }).length;
  const pages = [...targets];
  const additions = proposal.patches.flatMap(p => p.type === 'update_content' && p.payload.field === 'description' && product &&
    p.productId === product.id ? [p.payload.value.replace(product.description, '')] : []);
  const names: Record<string, string> = { layer: 'warmth', fit: 'size', sizing: 'size', fabric: 'material' };
  const answerableNeeds = product && additions.length && proposal.trigger.topic === 'product_description_misleading'
    ? Object.entries(product.facts).filter(([, fact]) => fact.trim() && additions.some(s => s.includes(fact)))
      .map(([key]) => names[key] ?? key) : undefined;
  const result = forecast(baseline(events, pages, contentsOnly ? 'set_contents' : 'all', answerableNeeds, taggedAsks),
    pages, kind, covered, evidence.length, perArm);
  if (answerableNeeds) result.answerableNeeds = answerableNeeds;
  return result;
}
