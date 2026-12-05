import { describe, expect, it } from 'vitest';
import { fixtures } from '../../contracts/fixture-data.js';
import type { Message } from '../../contracts/index.js';
import { diagnoseFromTemplate } from './diagnose.js';
import { matchingDetails, matchingFacetKeys } from './grounding.js';

describe(diagnoseFromTemplate.name, () => {
  it('links each quote to a triggering buyer message and identifies the product and detail', () => {
    const trigger = fixtures.proposal.proposal.trigger;
    const diagnosis = diagnoseFromTemplate(trigger, fixtures.messages, fixtures.view.products[0]);
    expect(diagnosis.rootCause).toContain('Thermal Top');
    expect(diagnosis.rootCause).toContain('warmth');
    expect(diagnosis.evidence).toEqual(fixtures.messages.slice(0, 5).map(m => ({
      messageId: m.id, quote: m.text, productId: m.productId, customerId: m.customerId, source: 'buyer' })));
  });
  it('counts distinct buyers per facet, and appends at most five marked test questions after them', () => {
    const product = { ...fixtures.view.products[0], facts: { warmth: 'A warm layer.', care: 'Wash cold.', material: 'Cotton.' },
      options: [{ id: 'size', label: 'Size', required: true, values: [{ id: 'm', label: 'M', surcharge: 0 }] }] };
    const msg = (id: string, customerId: string, text: string): Message => ({ ...fixtures.messages[0], id, customerId, text });
    const buyer = msg('a', 'one', 'Which fibres are in this?');
    const context = [msg('b', 'one', 'What other fibers are in this?'), msg('c', 'two', 'Can I use a cold wash?'),
      msg('d', 'three', 'How do I wash it?'), msg('e', 'four', 'Which size should I take?'),
      { ...msg('other', 'five', 'Is it warm?'), productId: 'another_item' }];
    const tests = Array.from({ length: 8 }, (_, i) => ({ ...msg('t' + i, 'visitor' + i, 'How warm is it? #' + i),
      experimentId: 'trial', arm: 'A' as const }));
    const trigger = { ...fixtures.proposal.proposal.trigger, messageIds: [buyer.id], customers: 1 };
    const diagnosis = diagnoseFromTemplate(trigger, [buyer], product, tests, [...context, tests[0]]);
    expect(diagnosis.facets).toEqual([{ key: 'care', buyers: 2, grounded: true },
      { key: 'material', buyers: 1, grounded: true }, { key: 'size', buyers: 1, grounded: false }]);
    expect(diagnosis.evidence.map(row => row.messageId)).toEqual(['a', 'b', 'c', 'd', 'e', 't0', 't1', 't2', 't3', 't4']);
    expect(diagnosis.evidence.slice(5).every(row => row.source === 'test' && row.arm === 'A')).toBe(true);
    expect(matchingDetails(product, ['Cold wash or warm wash?']).map(row => row.key)).toEqual(['care']);
    expect(matchingDetails(product, ['Can I wash it cold and is it warm outdoors?']).map(row => row.key)).toEqual(['care', 'warmth']);
    expect(matchingDetails({ ...product, facts: { sizes: 'Chest measurements run from 84 to 104 cm.' } }, ['Which size should I buy?']))
      .toEqual([{ key: 'sizes', text: 'Chest measurements run from 84 to 104 cm.' }]);
  });
  it('counts only catalog facets and keeps genuine sizing demand separate for pages with selectable sizes', () => {
    const product = { ...fixtures.view.products[0], facts: { warmth: 'Wear a mid layer.', material: 'Cotton.' },
      options: [{ id: 'size', label: 'Clothing size', required: true, values: [{ id: 'm', label: 'M', surcharge: 0 }] }] };
    expect(matchingFacetKeys(product, 'Deciding whether to pack a mid layer as well.')).toEqual(['warmth']);
    expect(matchingFacetKeys(product, 'And the charcoal turtleneck is a different grade?')).toEqual([]);
    expect(matchingFacetKeys(product, 'Can that go in my outfit?')).toEqual([]);
    expect(matchingFacetKeys(product, 'I packed size M.')).toEqual([]);
    expect(matchingFacetKeys(product, 'Which size fits me?')).toEqual(['size']);
    expect(matchingFacetKeys(product, 'Does this run small?')).toEqual(['size']);
    expect(matchingFacetKeys({ ...product, options: [] }, 'Which size fits me?')).toEqual([]);
  });
});
