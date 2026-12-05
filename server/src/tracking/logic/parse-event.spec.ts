import { expect, it } from 'vitest';
import { fixtures } from '../../contracts/fixture-data.js';
import { parseEvent } from './parse-event.js';

const { id: _id, ...event } = fixtures.events[0];
it('accepts live and experiment events and normalizes buyer and twin ids', () => {
  expect(parseEvent(event)).toEqual({ ok: event });
  expect(parseEvent({ ...event, sessionId: undefined, buyerId: 'buyer', pairId: 'pair' }))
    .toEqual({ ok: { ...event, sessionId: 'buyer', pairId: 'pair' } });
  expect(parseEvent({ ...event, arm: null, experimentId: null })).toHaveProperty('ok');
});
it.each([null, {}, { ...event, type: 'refund' }, { ...event, value: -1 }, { ...event, value: 10 },
  { ...event, type: 'buy', value: 0 }, { ...event, value: Infinity }, { ...event, arm: null },
  { ...event, arm: 'C' }, { ...event, buyerId: 'other' }, { ...event, at: 'invalid' }])(
  'rejects a malformed event', invalid => expect(parseEvent(invalid)).toHaveProperty('error'));

it('records explicit simulator provenance, including visits without an experiment', () => {
  const input = { ...event, sessionId: 'unassigned', experimentId: null, arm: null, simulated: true };
  expect(parseEvent(input)).toEqual({ ok: input });
  expect(parseEvent({ ...input, simulated: 'true' })).toHaveProperty('error');
});
