import { describe, expect, it } from 'vitest';
import type { Patch, Proposal, ShopEvent, StoreView } from '../../contracts/index.js';
import { fixtures } from '../../contracts/fixture-data.js';
import { baseline, forecast, measureProposal } from './measurability.js';

const store: StoreView = fixtures.view;
const top = store.products.find(p => p.id === 'thermal_top')!;
const leggings = store.products.find(p => p.id === 'fleece_leggings')!;
const starter = store.products.find(p => p.id === 'bundle_starter')!;
function event(id: string, sessionId: string, productId: string | null, type: ShopEvent['type'],
  extra: Partial<ShopEvent> = {}): ShopEvent {
  return { id, sessionId, productId, type, at: '2026-12-01T09:00:00Z', value: type === 'buy' ? 80 : 0,
    experimentId: null, arm: null, ...extra };
}
type Quote = Proposal['diagnosis']['evidence'][number] & { source: 'buyer' | 'test'; customerId: string };
const buyer = (messageId: string, customerId: string, quote: string): Quote => ({ messageId, customerId, quote, source: 'buyer' });
function proposal(topic: Proposal['trigger']['topic'], productId: string, patch: Patch, evidence: Quote[]): Proposal {
  const base = fixtures.proposal.proposal;
  return { ...base, trigger: { ...base.trigger, topic, productId, messageIds: evidence.filter(e => e.source === 'buyer').map(e => e.messageId) },
    diagnosis: { ...base.diagnosis, evidence }, patches: [patch] };
}

describe('proposal measurability', () => {
  it('counts unique finished target sessions, attributes checkout to the landing page, and excludes experimental visits', () => {
    const rows = [
      event('1', 'purchase', top.id, 'view'), event('2', 'purchase', top.id, 'ask'),
      event('3', 'purchase', top.id, 'ask'), event('4', 'purchase', leggings.id, 'buy'),
      event('5', 'purchase', leggings.id, 'buy'), event('6', 'purchase', null, 'leave'),
      event('7', 'depart', top.id, 'view'), event('8', 'depart', null, 'leave'),
      event('9', 'other_landing', leggings.id, 'view'), event('10', 'other_landing', top.id, 'view'),
      event('11', 'other_landing', top.id, 'buy'),
      event('12', 'unfinished', top.id, 'view'), event('13', 'unfinished', top.id, 'ask'),
      event('14', 'trial', top.id, 'view', { experimentId: 'x', arm: 'B' }),
      event('15', 'trial', top.id, 'buy', { experimentId: 'x', arm: 'B' }),
      event('16', 'unfinished', top.id, 'buy', { experimentId: 'x', arm: 'A' }),
    ];
    expect(baseline(rows, [top.id])).toEqual({ sessions: 2, askers: 1, buyers: 1 });
    expect(baseline(rows, ['absent'])).toEqual({ sessions: 0, askers: 0, buyers: 0 });
  });

  it('uses the inclusive 2.24 pooled two-proportion threshold', () => {
    // At A=784/16017, B=0 and 100 shoppers/arm, the pooled z-score is exactly 56/25.
    const threshold = forecast({ sessions: 16017, askers: 784, buyers: 0 }, [top.id], 'clarity', 1, 1, 100);
    expect(threshold.z).toBeCloseTo(2.24, 12);
    expect(threshold.measurable).toBe(true);
    expect(forecast({ sessions: 16017, askers: 783, buyers: 0 }, [top.id], 'clarity', 1, 1, 100).measurable).toBe(false);
  });

  it('declines a fully covered name clarification when even eliminating the 2% question rate is undetectable', () => {
    const rows = Array.from({ length: 100 }, (_, i) => [
      event('v' + i, String(i), starter.id, 'view'),
      ...(i < 2 ? [event('q' + i, String(i), starter.id, 'ask', { reason: 'unclear:set_contents' })] : []),
      event('l' + i, String(i), null, 'leave'),
    ]).flat();
    const rename: Patch = { id: 'rename', type: 'update_content', productId: starter.id,
      payload: { field: 'name', value: starter.name + ' — 1 × Thermal Top + 1 × Wool Socks' } };
    const check = measureProposal(proposal('product_name_misleading', starter.id, rename,
      [buyer('a', 'one', 'What comes in this set?'), buyer('b', 'two', 'Is a thermal top included?')]), store, rows, 200);
    expect(check).toMatchObject({ kind: 'clarity', targets: [starter.id], sessions: 100, askers: 2,
      covered: 2, questions: 2, baselineRate: 0.02, predictedRate: 0, measurable: false });
    expect(check.z).toBeCloseTo(2.0100756305, 9);
  });

  it('credits a contents-only rename, description or FAQ only for matched independent askers', () => {
    const contents = '1 × Thermal Top + 1 × Wool Socks';
    const patches: Patch[] = [
      { id: 'name', type: 'update_content', productId: starter.id, payload: { field: 'name', value: starter.name + ' — ' + contents } },
      { id: 'description', type: 'update_content', productId: starter.id, payload: { field: 'description', value: starter.description + ' ' + contents } },
      { id: 'faq', type: 'add_faq', productId: starter.id, payload: { id: 'items', q: 'What is included?', a: contents } },
    ];
    const rows = Array.from({ length: 100 }, (_, i) => {
      const id = String(i);
      return [event('v' + id, id, starter.id, 'view'),
        ...(i < 60 ? [event('s' + id, id, starter.id, 'ask', { reason: 'unclear:size',
          text: 'Which size should I get for this set?' })] : []),
        ...(i < 2 ? [event('c' + id, id, starter.id, 'ask', i === 0
          ? { text: 'Does this bundle come with socks?' } : { reason: 'unclear:bundle_contents' })] : []),
        event('l' + id, id, null, 'leave')];
    }).flat();
    rows.push(event('duplicate', '0', starter.id, 'ask', { text: 'What comes in this set?' }),
      event('size_guide', '2', starter.id, 'ask', { text: 'Is a size guide included?' }),
      event('wrong_page', '3', leggings.id, 'ask', { text: 'Which items come with this?' }),
      event('trial', '4', starter.id, 'ask', { reason: 'unclear:contents', experimentId: 'x', arm: 'A' }),
      event('pending', 'new', starter.id, 'ask', { reason: 'unclear:contents' }));
    const evidence = [buyer('a', 'one', 'What comes in this set?')];
    for (const patch of patches) {
      const request = proposal('product_name_misleading', starter.id, patch, evidence);
      const check = measureProposal(request, store, rows, 200);
      expect(check).toMatchObject({ questionScope: 'set_contents', sessions: 100, askers: 60,
        contentsAskers: 2, buyers: 0, covered: 1, baselineRate: 0.6, measurable: false });
      expect(check.predictedRate).toBeCloseTo(0.58);
      const additional = Array.from({ length: 40 }, (_, i) => event('new' + i, String(i + 2), starter.id, 'ask',
        { text: 'Are the gloves included?' }));
      const rechecked = forecast(baseline([...rows, ...additional], check.targets, check.questionScope),
        check.targets, check.kind, check.covered, check.questions, check.perArm);
      expect(rechecked).toMatchObject({ sessions: 100, askers: 60, contentsAskers: 42, measurable: true });
      expect(rechecked.predictedRate).toBeCloseTo(0.18);
    }
  });

  it('measures the combined description against each distinct buyer question once, excluding simulated evidence', () => {
    const warmth = buyer('w', 'one', 'How warm is this?');
    const evidence: Quote[] = [warmth, buyer('m', 'one', 'What fabric is it made of?'), buyer('s', 'two', 'What size should I get?'),
      { ...warmth }, { messageId: 'test', customerId: 'sim', quote: 'What material is it?', source: 'test' }];
    const patch: Patch = { id: 'description', type: 'update_content', productId: top.id,
      payload: { field: 'description', value: [top.description, top.facts.warmth, top.facts.material].join(' ') } };
    const rows = [event('v', '1', top.id, 'view'), event('a', '1', top.id, 'ask'), event('l', '1', null, 'leave'),
      event('v2', '2', top.id, 'view'), event('l2', '2', null, 'leave')];
    const check = measureProposal(proposal('product_description_misleading', top.id, patch, evidence), store, rows, 200);
    expect(check).toMatchObject({ questions: 3, covered: 2, baselineRate: 0.5, kind: 'clarity' });
    expect(check.predictedRate).toBeCloseTo(1 / 6);
  });

  it('counts a new bundle against completed component-page traffic and requests for the exact composition', () => {
    const evidence = [buyer('yes', 'one', 'Can I buy a Thermal Top and Fleece Leggings together?'),
      buyer('no', 'two', 'Can I buy two Thermal Tops and Fleece Leggings together?')];
    const patch: Patch = { id: 'bundle', type: 'add_bundle', productId: null, payload: { id: 'pair', name: 'Pair',
      description: 'A top and leggings.', items: [{ productId: top.id, quantity: 1 }, { productId: leggings.id, quantity: 1 }], price: 153 } };
    const rows = [event('t', '1', top.id, 'view'), event('l', '1', null, 'leave'),
      event('f', '2', leggings.id, 'view'), event('b', '2', 'wool_socks', 'buy'),
      event('s', '3', 'wool_socks', 'view'), event('t2', '3', top.id, 'buy')];
    const check = measureProposal(proposal('bundle_offer', top.id, patch, evidence), store, rows, 200);
    expect(check).toMatchObject({ kind: 'conversion', sessions: 2, buyers: 1, covered: 1, questions: 2,
      baselineRate: 0.5, predictedRate: 0.75 });
    expect(new Set(check.targets)).toEqual(new Set([top.id, leggings.id]));
  });

  it('credits only newly added answers and gives no measurable lift for an uncovered question', () => {
    const populated = { ...top, description: top.description + ' ' + top.facts.material };
    const view = { ...store, products: store.products.map(p => p.id === top.id ? populated : p) };
    const patch: Patch = { id: 'warmth', type: 'update_content', productId: top.id,
      payload: { field: 'description', value: populated.description + ' ' + top.facts.warmth } };
    const evidence = [buyer('m', 'one', 'What material is it made of?')];
    const rows = [event('v', '1', top.id, 'view'), event('a', '1', top.id, 'ask'), event('l', '1', null, 'leave')];
    const check = measureProposal(proposal('product_description_misleading', top.id, patch, evidence), view, rows, 200);
    expect(check).toMatchObject({ covered: 0, questions: 1, baselineRate: 1, predictedRate: 1, z: 0, measurable: false });
  });

  it('withholds a numeric forecast without completed sessions and cannot reduce a zero question rate', () => {
    const empty = forecast({ sessions: 0, askers: 0, buyers: 0 }, [top.id], 'clarity', 1, 1, 200);
    expect(empty).toMatchObject({ baselineRate: null, predictedRate: null, z: 0, measurable: false });
    const alreadyClear = forecast({ sessions: 100, askers: 0, buyers: 12 }, [top.id], 'clarity', 1, 1, 200);
    expect(alreadyClear).toMatchObject({ baselineRate: 0, predictedRate: 0, z: 0, measurable: false });
    const noEvidence = forecast({ sessions: 100, askers: 12, buyers: 8 }, [top.id], 'conversion', 0, 0, 200);
    expect(noEvidence).toMatchObject({ baselineRate: 0.08, predictedRate: 0.08, z: 0, measurable: false });
  });

  it('rejects impossible coverage counts and invalid per-arm targets before forecasting', () => {
    const counts = { sessions: 100, askers: 10, buyers: 20 };
    for (const [covered, questions, perArm] of [[2, 1, 200], [-1, 5, 200], [0.5, 5, 200], [1, 2, 0], [1, 2, NaN]]) {
      expect(() => forecast(counts, [top.id], 'clarity', covered, questions, perArm)).toThrow(RangeError);
    }
  });
});

it('caps a description forecast by incomplete evidence coverage and untouched independent needs', () => {
  const rows = Array.from({ length: 100 }, (_, i) => [
    event('v' + i, String(i), top.id, 'view'),
    ...(i < 50 ? [event('q' + i, String(i), top.id, 'ask', { reason: i < 20 ? 'unclear:warmth' : 'unclear:size' })] : []),
    event('l' + i, String(i), null, 'leave'),
  ]).flat();
  const patch: Patch = { id: 'edit', type: 'update_content', productId: top.id,
    payload: { field: 'description', value: top.description + ' ' + top.facts.warmth } };
  const simple = { ...buyer('one', 'a', 'Is this enough warmth?'), factKeys: ['warmth'] };
  const mixed = { ...buyer('two', 'b', 'How warm is it and what material is it?'), factKeys: ['warmth', 'material'] };
  const check = measureProposal(proposal('product_description_misleading', top.id, patch, [simple, mixed]), store, rows, 200);
  expect(check).toMatchObject({ covered: 1, questions: 2, uncoveredAskers: 30, baselineRate: 0.5, predictedRate: 0.3 });
});
