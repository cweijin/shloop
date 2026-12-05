import type { Patch, Proposal, Rules, StoreView, Verdict } from '../../contracts/index.js';
import { maxProductNameLength, minimumBundlePrice, unverifiedSellerNotes, roundMoney } from './grounding.js';
import { groundedCandidates, patchKey } from './propose.js';

function priceIsValid(price: number): boolean {
  return Number.isFinite(price) && price >= 0 && roundMoney(price) === price;
}

function normalized(text: string): string {
  return text.normalize('NFKC').toLowerCase().replace(/[‐‑–—−]/g, '-').replace(/\s+/g, ' ').trim();
}

function displayText(patch: Patch): string[] {
  switch (patch.type) {
    case 'update_content': return [patch.payload.value];
    case 'add_faq': return [patch.payload.q, patch.payload.a];
    case 'add_option_group': return [patch.payload.label, ...patch.payload.values.map(v => v.label)];
    case 'add_bundle': return [patch.payload.name, patch.payload.description];
  }
}

export interface SellerNoteAssessment { instruction: string; allowed: boolean }

export function validateProposal(proposal: Proposal, store: StoreView, rules: Rules,
  assessments: readonly SellerNoteAssessment[] = []): Verdict {
  const violations: string[] = [];
  const warn = (message: string) => violations.push(message);
  const failed = (message: string): Verdict => ({ proposalId: proposal.id, status: 'fail', violations: [message] });
  if (!rules || !Number.isFinite(rules.maxBundleDiscountPct) || rules.maxBundleDiscountPct < 0 || rules.maxBundleDiscountPct > 100 ||
      !rules.priceFloor || typeof rules.priceFloor !== 'object' || Array.isArray(rules.priceFloor) ||
      Object.values(rules.priceFloor).some(price => !priceIsValid(price)) ||
      !Array.isArray(rules.bannedClaims) || rules.bannedClaims.some(claim => typeof claim !== 'string') ||
      (rules.merchantNotes !== undefined && typeof rules.merchantNotes !== 'string')) return failed('Seller rules are invalid.');
  if (!Array.isArray(proposal.patches) || !proposal.patches.length || proposal.patches.some(p => !p || typeof p !== 'object')) {
    return failed('No valid grounded change was proposed.');
  }
  const candidates = groundedCandidates(proposal.diagnosis, proposal.trigger, store, rules);
  // Match complete interventions. This binds descriptions, names, FAQ text and option labels to this issue's facts.
  const grounded = candidates.some(candidate => patchKey(candidate) === patchKey(proposal.patches));
  for (const patch of proposal.patches) {
    const p = store.products.find(item => item.id === patch.productId);
    if (patch.type !== 'add_bundle' && !p) warn(`Unknown target product: ${patch.productId}.`);
    if (!['update_content', 'add_faq', 'add_option_group', 'add_bundle'].includes(patch.type)) {
      warn('Unknown patch type.');
      continue;
    }
    if (!patch.payload || typeof patch.payload !== 'object' ||
        (patch.type === 'add_option_group' && (!Array.isArray(patch.payload.values) || patch.payload.values.some(v => !v))) ||
        (patch.type === 'add_bundle' && (!Array.isArray(patch.payload.items) || patch.payload.items.some(i => !i)))) {
      warn('Invalid patch payload.');
      continue;
    }
    const name = patch.type === 'add_bundle' ? patch.payload.name
      : patch.type === 'update_content' && patch.payload.field === 'name' ? patch.payload.value : undefined;
    if (typeof name === 'string' && Array.from(name).length > maxProductNameLength) {
      warn('Product names must be under 60 characters.');
    }
    for (const text of displayText(patch)) {
      if (typeof text !== 'string' || !text.trim()) { warn('Visible wording must contain text.'); continue; }
      const wording = normalized(text);
      if (/without a temperature guarantee/i.test(rules.merchantNotes ?? '') &&
          /guarantee|guaranteed|promise|rated for/i.test(wording) && /temperature|\d+\s*°|degrees/i.test(wording)) {
        warn('The merchant prohibits temperature guarantees.');
      }
      for (const claim of rules.bannedClaims) {
        if (claim.trim() && wording.includes(normalized(claim))) warn(`Banned claim: ${claim}.`);
      }
    }
    if (patch.type === 'add_bundle') {
      const b = patch.payload;
      if (!b.id || patch.productId !== null || store.products.some(item => item.id === b.id)) warn('The bundle must have a new catalog ID.');
      const seen = new Set<string>();
      let total = 0;
      let count = 0;
      for (const line of b.items) {
        const item = store.products.find(x => x.id === line.productId);
        if (!item || item.bundle || !Number.isSafeInteger(line.quantity) || line.quantity < 1 || seen.has(line.productId)) {
          warn('A bundle needs distinct catalog items and positive whole quantities.');
          continue;
        }
        if (!priceIsValid(item.price) || item.price < (rules.priceFloor[item.id] ?? 0)) warn(`Invalid catalog price for ${item.id}.`);
        seen.add(item.id);
        count += line.quantity;
        total += line.quantity * item.price;
      }
      if (count < 2) warn('A bundle needs at least two units.');
      const minimum = Math.max(rules.priceFloor[b.id] ?? 0, minimumBundlePrice(total, rules.maxBundleDiscountPct));
      if (!priceIsValid(b.price) || b.price < minimum) warn(`Bundle price must be valid and at least RM${minimum.toFixed(2)}.`);
    }
    if (patch.type === 'add_option_group') {
      if (!p?.bundle) warn('A bundle option needs a bundle.');
      if (!patch.payload.values.length || patch.payload.values.some(v => !priceIsValid(v.surcharge))) warn('Invalid option values or surcharges.');
    }
  }
  if (proposal.patches.length && !grounded) warn('The proposed wording, choices or price are not supported by the evidence and the merchant’s catalog or policies.');
  for (const instruction of unverifiedSellerNotes(rules)) {
    const matches = Array.isArray(assessments) ? assessments.filter(a => a?.instruction === instruction) : [];
    if (matches.length !== 1 || matches[0].allowed !== true) warn(`Seller rule did not pass: ${instruction}`);
  }
  return { proposalId: proposal.id, status: violations.length ? 'fail' : 'pass', violations: [...new Set(violations)] };
}
