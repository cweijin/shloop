import { describe, expect, it } from 'vitest';
import { fixtures } from '../../contracts/fixture-data.js';
import { diagnoseFromTemplate } from './diagnose.js';

describe(diagnoseFromTemplate.name, () => {
  it('links each quote to a triggering buyer message and identifies the product and detail', () => {
    const trigger = fixtures.proposal.proposal.trigger;
    const diagnosis = diagnoseFromTemplate(trigger, fixtures.messages, fixtures.view.products[0]);
    expect(diagnosis.rootCause).toContain('Thermal Top');
    expect(diagnosis.rootCause).toContain('warmth');
    expect(diagnosis.evidence).toEqual(fixtures.messages.slice(0, 5).map(m => ({ messageId: m.id, quote: m.text })));
  });
});
