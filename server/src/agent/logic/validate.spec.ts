import { describe, expect, it } from 'vitest';
import { fixtures } from '../../contracts/fixture-data.js';
import type { Proposal, Rules } from '../../contracts/index.js';
import { proposeFromTemplate } from './propose.js';
import { validateProposal } from './validate.js';
import { unverifiedSellerNotes } from './grounding.js';

const { view, rules } = fixtures;
const original = fixtures.proposal.proposal;
const proposal = () => proposeFromTemplate(original.diagnosis, original.trigger, view, 1, rules);
const verdict = (p: Proposal, r: Rules = rules) => validateProposal(p, view, r);

describe(validateProposal.name, () => {
  it('accepts catalog text and fails closed on every unverified written seller rule', () => {
    expect(verdict(proposal()).status).toBe('pass');
    const extra = { ...rules, merchantNotes: 'Use the listed prices. Keep the existing name. Mention no delivery dates.' };
    const notes = unverifiedSellerNotes(extra);
    expect(notes).toEqual(['Keep the existing name.', 'Mention no delivery dates.']);
    const checks = notes.map(instruction => ({ instruction, allowed: true }));
    expect(verdict(proposal(), extra).status).toBe('fail');
    expect(validateProposal(proposal(), view, extra, checks).status).toBe('pass');
    expect(validateProposal(proposal(), view, extra, checks.slice(0, 1)).status).toBe('fail');
    expect(validateProposal(proposal(), view, extra, [...checks, checks[0]]).status).toBe('fail');
    expect(validateProposal(proposal(), view, extra, [{ ...checks[0], allowed: false }, checks[1]]).status).toBe('fail');
  });
  it('checks all displayed claims, including FAQ prompts, and rejects an unsupported claim', () => {
    const p = proposal();
    p.patches = [{ id: 'p', type: 'add_faq', productId: 'thermal_top', payload: { id: 'a', q: 'Is it waterproof?', a: 'Rated -30°C.' } }];
    const v = verdict(p);
    expect(v.status).toBe('fail');
    expect(v.violations.join(' ')).toMatch(/waterproof/);
    expect(v.violations.join(' ')).toMatch(/-30°C/);
    p.patches = [{ id: 'p', type: 'add_faq', productId: 'thermal_top', payload: { id: 'a', q: 'What is it made of?', a: 'Made entirely of silk.' } }];
    expect(verdict(p).status).toBe('fail');
  });
  it('passes grounded bundles automatically and rejects discounts below the configured floor', () => {
    const trigger = { ...original.trigger, topic: 'bundle_offer' as const };
    const diagnosis = { ...original.diagnosis, evidence: [{ messageId: trigger.messageIds[0], quote: 'Can I buy thermal top and fleece leggings together?' }] };
    const p = proposeFromTemplate(diagnosis, trigger, view, 1, rules);
    const patch = p.patches[0];
    expect(verdict(p).status).toBe('pass');
    if (patch.type !== 'add_bundle') throw new Error('expected a bundle');
    // RM180 at a 12.345% cap has an exact lower bound of RM157.779.
    patch.payload.price = 157.77;
    expect(verdict(p, { ...rules, maxBundleDiscountPct: 12.345 }).violations.join(' ')).toContain('157.78');
    patch.payload.price = 1;
    const v = verdict(p, { ...rules, priceFloor: { ...rules.priceFloor, [patch.payload.id]: 170 } });
    expect(v.status).toBe('fail');
    expect(v.violations.join(' ')).toContain('170.00');
  });
  it('rejects invalid numerical seller rules before considering any proposal', () => {
    for (const pct of [-1, 101, NaN, Infinity]) expect(verdict(proposal(), { ...rules, maxBundleDiscountPct: pct }).status).toBe('fail');
    expect(verdict(proposal(), { ...rules, priceFloor: { thermal_top: -1 } }).status).toBe('fail');
  });
  it('rejects invalid quantities, duplicate lines, unknown items and nested bundles', () => {
    const trigger = { ...original.trigger, topic: 'bundle_offer' as const };
    const diagnosis = { ...original.diagnosis, evidence: [{ messageId: trigger.messageIds[0], quote: 'Can I buy thermal top and fleece leggings together?' }] };
    for (const line of [{ productId: 'wool_socks', quantity: 0 }, { productId: 'wool_socks', quantity: 1.5 },
      { productId: 'thermal_top', quantity: 1 }, { productId: 'unknown', quantity: 1 }, { productId: 'bundle_starter', quantity: 1 }]) {
      const p = proposeFromTemplate(diagnosis, trigger, view, 1, rules);
      const patch = p.patches[0];
      if (patch.type !== 'add_bundle') throw new Error('expected a bundle');
      patch.payload.items.push(line);
      expect(verdict(p).status).toBe('fail');
    }
  });
});
