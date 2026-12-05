import { expect, it } from 'vitest';
import { fixtures } from '../../contracts/fixture-data.js';
import { askToMessage } from './ask-to-message.js';

it('forwards a question with the original buyer and experiment context', () => {
  const ask = fixtures.events[1];
  expect(askToMessage(ask)).toEqual({ id: ask.id, at: ask.at, customerId: ask.sessionId, enquiryId: ask.sessionId,
    productId: ask.productId, experimentId: ask.experimentId, arm: ask.arm, text: ask.text });
  expect(askToMessage(fixtures.events[0])).toBeNull();
  expect(askToMessage({ ...ask, text: ' ' })).toBeNull();
});
