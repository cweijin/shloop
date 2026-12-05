import type { Diagnosis, Patch, Product, Proposal, Rules, StoreView, Trigger } from '../../contracts/index.js';
import { requestedSecondTopColours } from './swap-intent.js';
import { bundleContents, excludedItemNote, maxProductNameLength, buyerEvidence, matchingPolicy, minimumBundlePrice, packingChoice, rankedBuyerFacets, requestedBundleItems, roundMoney } from './grounding.js';

function sentence(value: string) {
  const text = value.trim();
  return !text || /[.!?。！？]$/.test(text) ? text : text + '.';
}

function normalized(value: string): string {
  return ' ' + value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim() + ' ';
}

function visibleAnswer(product: Product, answer: string): boolean {
  return [product.name, product.description, ...product.faq.map(row => row.a)].some(text => normalized(text).includes(normalized(answer)));
}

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
  const buyers = buyerEvidence(diagnosis, trigger);
  const questions = buyers.map(e => e.quote);
  if (!questions.length) return [];
  const product = store.products.find(p => p.id === trigger.productId);
  const options: Patch[][] = [];
  const makeId = (key: string) => `patch_${trigger.id}_${key}`;
  const update = (p: Product, field: 'description' | 'name', value: string): Patch =>
    ({ id: makeId(`${p.id}_${field}`), type: 'update_content', productId: p.id, payload: { field, value: field === 'description' ? sentence(value) : value } });
  const faq = (p: Product, key: string, q: string, a: string): Patch =>
    ({ id: makeId(`${p.id}_${key}`), type: 'add_faq', productId: p.id, payload: { id: `info_${key}`, q, a } });
  const show = (p: Product, key: string, question: string, answer: string) => {
    if (visibleAnswer(p, answer)) return;
    options.push([update(p, 'description', `${sentence(p.description)} ${answer}`.trim())]);
    if (!p.faq.some(row => row.id === `info_${key}`)) options.push([faq(p, key, question, answer)]);
  };

  if (trigger.topic === 'policy_misleading') {
    const policy = matchingPolicy(store.policies, questions);
    if (policy) {
      const pages = product ? [product] : trigger.productId === null ? store.products : [];
      const missing = pages.filter(p => !visibleAnswer(p, policy.text));
      if (missing.length) options.push(missing.map(p => update(p, 'description', `${sentence(p.description)} ${policy.text}`.trim())));
      const faqPages = missing.filter(p => !p.faq.some(row => row.id === `info_${policy.id}`));
      if (faqPages.length) options.push(faqPages.map(p => faq(p, policy.id, policy.title, policy.text)));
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
        const label = (text: string, quantity: number) => quantity === 1 ? text : `${quantity} × ${text}`;
        let name = items.map(x => label(x.product.name, x.quantity)).join(' + ');
        if (Array.from(name).length > maxProductNameLength && items.every(x => x.product.facts.sku)) {
          name = items.map(x => label(x.product.facts.sku, x.quantity)).join(' + ');
        }
        if (Number.isFinite(price) && Array.from(name).length <= maxProductNameLength) {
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
    const details = rankedBuyerFacets(product, buyers).filter(f => f.grounded)
      .map(f => ({ key: f.key, text: product.facts[f.key] }));
    if (trigger.topic === 'product_name_misleading') {
      const qualifier = bundleContents(product, store) ?? details[0]?.text;
      const exclusion = excludedItemNote(product);
      const newName = exclusion ? `${product.name} (${exclusion})` : `${product.name} — ${qualifier}`;
      if (qualifier && !normalized(product.name).includes(normalized(exclusion ?? qualifier)) &&
          Array.from(newName).length <= maxProductNameLength) {
        options.push([update(product, 'name', newName)]);
      }
      if (product.bundle && qualifier) show(product, 'contents', 'What is included?', qualifier);
    }
    const missing = details.filter(detail => !visibleAnswer(product, detail.text));
    // An explicit fact can be buried in a longer sentence. Give that exact fact a lead sentence once.
    const buried = details.filter(d => buyers.some(b => b.factKeys?.includes(d.key)) &&
      normalized(product.description).includes(normalized(d.text)) &&
      ![product.name, ...product.faq.map(row => row.a)].some(t => normalized(t).includes(normalized(d.text))) &&
      !product.description.split(/[.!?。！？]+/u).some(s => normalized(s) === normalized(d.text)));
    const visibleEdit = (selected: typeof details) => {
      const lead = selected.filter(d => buried.includes(d)).map(d => d.text);
      const end = selected.filter(d => !buried.includes(d)).map(d => d.text);
      return update(product, 'description', [...new Set(lead), product.description, ...new Set(end)].filter(Boolean).map(sentence).join(' '));
    };
    const actionable = details.filter(d => missing.includes(d) || buried.includes(d));
    if (trigger.topic === 'product_description_misleading' && actionable.length > 1) options.push([visibleEdit(actionable)]);
    for (const detail of actionable) options.push([visibleEdit([detail])]);
    for (const detail of missing) {
      if (!product.faq.some(row => row.id === `info_${detail.key}`)) {
        options.push([faq(product, detail.key, `What should I know about ${detail.key}?`, detail.text)]);
      }
    }
  }

  // The shopper reads names and descriptions. Preserve issue-specific priority within the visible edits.
  options.sort((a, b) => Number(a[0].type === 'add_faq') - Number(b[0].type === 'add_faq'));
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
