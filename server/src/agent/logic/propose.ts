import type { Diagnosis, Patch, Product, Proposal, Rules, StoreView, Trigger } from '../../contracts/index.js';
import { requestedSecondTopColours } from './swap-intent.js';
import { bundleContents, matchingDetails, matchingPolicy, minimumBundlePrice, packingChoice, requestedBundleItems, roundMoney } from './grounding.js';

export function patchKey(patches: readonly Patch[]): string {
  // Patch IDs identify attempts. The content determines whether an intervention was already tried.
  return JSON.stringify(patches.map(({ type, productId, payload }) => [type, productId, payload]), (_key, value: unknown) => {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)));
    }
    return value;
  });
}

export function groundedCandidates(diagnosis: Diagnosis, trigger: Trigger, store: StoreView, rules?: Rules,
  previous: readonly (readonly Patch[])[] = []): Patch[][] {
  const sourceIds = new Set(trigger.messageIds);
  const questions = diagnosis.evidence.filter(e => sourceIds.has(e.messageId) && e.quote.trim()).map(e => e.quote);
  if (!questions.length) return [];
  const product = store.products.find(p => p.id === trigger.productId);
  const options: Patch[][] = [];
  const makeId = (key: string) => `patch_${trigger.id}_${key}`;
  const update = (p: Product, field: 'description' | 'name', value: string): Patch =>
    ({ id: makeId(`${p.id}_${field}`), type: 'update_content', productId: p.id, payload: { field, value } });
  const faq = (p: Product, key: string, q: string, a: string): Patch =>
    ({ id: makeId(`${p.id}_${key}`), type: 'add_faq', productId: p.id, payload: { id: `info_${key}`, q, a } });
  const show = (p: Product, key: string, question: string, answer: string) => {
    if (!p.description.includes(answer)) options.push([update(p, 'description', `${p.description} ${answer}`.trim())]);
    if (!p.faq.some(row => row.id === `info_${key}` || row.a === answer)) options.push([faq(p, key, question, answer)]);
  };

  if (trigger.topic === 'policy_misleading') {
    const policy = matchingPolicy(store.policies, questions);
    if (policy) {
      const pages = product ? [product] : trigger.productId === null ? store.products : [];
      const needed = pages.filter(p => !p.faq.some(row => row.a === policy.text || row.id === `info_${policy.id}`));
      if (needed.length) options.push(needed.map(p => faq(p, policy.id, policy.title, policy.text)));
      const descriptions = pages.filter(p => !p.description.includes(policy.text));
      if (descriptions.length) options.push(descriptions.map(p => update(p, 'description', `${p.description} ${policy.text}`.trim())));
    }
  } else if (trigger.topic === 'bundle_offer') {
    const items = requestedBundleItems(trigger.productId, questions, store);
    if (items.length && (trigger.productId === null || product)) {
      const id = `bundle_${items.map(({ product: p, quantity }) => quantity === 1 ? p.id : `${quantity}x_${p.id}`).join('_')}`;
      const existing = store.products.some(p => p.id === id || (p.bundle?.items.length === items.length &&
        items.every(item => p.bundle!.items.some(row => row.productId === item.product.id && row.quantity === item.quantity))));
      if (!existing) {
        const total = roundMoney(items.reduce((sum, x) => sum + x.product.price * x.quantity, 0));
        const price = Math.max(minimumBundlePrice(total, rules?.maxBundleDiscountPct ?? 0), rules?.priceFloor?.[id] ?? 0);
        const name = items.map(x => x.quantity === 1 ? x.product.name : `${x.quantity} × ${x.product.name}`).join(' + ');
        if (Number.isFinite(price)) {
          options.push([{ id: makeId('bundle'), type: 'add_bundle', productId: null, payload: { id, name,
            description: items.map(x => `${x.quantity} × ${x.product.name}`).join(' + '),
            items: items.map(x => ({ productId: x.product.id, quantity: x.quantity })), price } }]);
        }
      }
    }
  } else if (product && trigger.topic === 'bundle_swap' && product.bundle) {
    const choice = packingChoice(product, store);
    if (choice && !product.options.some(group => group.id === choice.id) &&
        questions.some(q => requestedSecondTopColours(q, choice.values.map(value => value.id)).length > 0)) {
      options.push([{ id: makeId('colour'), type: 'add_option_group', productId: product.id, payload: choice }]);
    }
    const policy = store.policies.find(p => p.title.toLowerCase().includes(product.name.toLowerCase()) && /pack/i.test(p.title));
    if (policy) show(product, policy.id, policy.title, policy.text);
  } else if (product && (trigger.topic === 'product_description_misleading' || trigger.topic === 'product_name_misleading')) {
    const details = matchingDetails(product, questions);
    if (trigger.topic === 'product_name_misleading') {
      const qualifier = bundleContents(product, store) ?? details[0]?.text ?? product.description;
      if (qualifier && !product.name.includes(qualifier)) options.push([update(product, 'name', `${product.name} — ${qualifier}`)]);
      if (product.bundle && qualifier) show(product, 'contents', 'What is included?', qualifier);
      else if (qualifier && !details.length) show(product, 'product', 'What is this product?', qualifier);
    }
    for (const detail of details) show(product, detail.key, `What should I know about ${detail.key}?`, detail.text);
  }

  const seen = new Set(previous.map(patchKey));
  return options.filter(patches => {
    const key = patchKey(patches);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function proposeFromTemplate(diagnosis: Diagnosis, trigger: Trigger, store: StoreView, attempt: number,
  rules?: Rules, previous: readonly (readonly Patch[])[] = [], candidateIndex = 0): Proposal {
  const candidates = groundedCandidates(diagnosis, trigger, store, rules, previous);
  const patches = candidates[candidateIndex] ?? [];
  const conversion = patches.some(p => p.type === 'add_bundle' || p.type === 'add_option_group');
  const hypothesis = patches.length === 0 ? 'No untested change is supported by the available evidence and merchant data.'
    : conversion ? 'Offering the requested choice will increase the share of shoppers who buy.'
      : 'Showing the merchant’s answer on the page will reduce the share of shoppers who need to ask.';
  return { id: `proposal_${trigger.id}_${attempt}`, trigger, diagnosis, patches, hypothesis, attempt, createdAt: new Date().toISOString() };
}
