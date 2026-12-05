import type { Diagnosis, Message, Product, Trigger } from '../../contracts/index.js';
import { isRealBuyer } from '../buyer-source.js';
import { matchingFacetKeys, rankedBuyerFacets, type BuyerFacet, type FacetQuote } from './grounding.js';

export interface BuyerDiagnosis extends Diagnosis { evidence: FacetQuote[]; facets: BuyerFacet[] }

export function collectEvidence(trigger: Trigger, messages: Message[], product: Product | undefined,
  testMessages: readonly Message[] = [], additionalBuyers: readonly Message[] = []): FacetQuote[] {
  const byId = new Map(messages.map(message => [message.id, message]));
  const seen = new Set<string>();
  const evidence: FacetQuote[] = [];
  function add(message: Message | undefined, source: 'buyer' | 'test') {
    if (!message?.text.trim() || seen.has(message.id) || (source === 'buyer' && !isRealBuyer(message))) return;
    seen.add(message.id);
    evidence.push({ messageId: message.id, customerId: message.customerId, productId: message.productId, quote: message.text,
      source, ...(source === 'test' && message.arm ? { arm: message.arm } : {}) });
  }
  for (const id of trigger.messageIds) add(byId.get(id), 'buyer');
  if (evidence.length && product && trigger.topic === 'product_description_misleading') {
    for (const message of additionalBuyers) {
      if (message.productId === product.id && matchingFacetKeys(product, message.text).length) add(message, 'buyer');
    }
  }
  const samples = new Set<string>();
  for (const m of testMessages) {
    if (samples.size >= 5) break;
    if (!m.text.trim() || seen.has(m.id) || m.productId !== trigger.productId) continue;
    const key = JSON.stringify([m.arm ?? null, m.text.trim().toLowerCase()]);
    if (samples.has(key)) continue;
    samples.add(key);
    add(m, 'test');
  }
  return evidence;
}

export function diagnoseFromTemplate(trigger: Trigger, messages: Message[], product: Product | undefined,
  testMessages: readonly Message[] = [], additionalBuyers: readonly Message[] = []): BuyerDiagnosis {
  const evidence = collectEvidence(trigger, messages, product, testMessages, additionalBuyers);
  const facets = product ? rankedBuyerFacets(product, evidence) : [];
  const subject = product?.name ?? trigger.productId ?? 'the store';
  const cause = {
    product_description_misleading: facets.length
      ? 'Buyers asked about ' + facets.map(f => `${f.key} (${f.buyers} distinct ${f.buyers === 1 ? 'buyer' : 'buyers'}${f.grounded ? '' : ', no catalog fact'})`).join(', ') + '.'
      : 'Buyers are asking for a product detail that the description does not make clear.',
    product_name_misleading: 'Buyers are unsure what the product name includes or describes.',
    bundle_swap: 'Buyers cannot tell which changes they can make when choosing the bundle.',
    bundle_offer: 'Buyers are asking to purchase catalog items together.',
    policy_misleading: 'Buyers need the merchant’s policy explained at the point of purchase.',
    none: 'No actionable issue was identified.',
  }[trigger.topic];
  return { id: `diagnosis_${trigger.id}`, triggerId: trigger.id, rootCause: `${subject}: ${cause}`, evidence, facets };
}
