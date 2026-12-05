import { expect, it } from 'vitest';
import type { Message, ShopEvent, TagResult } from '../../contracts/index.js';
import { taggedNameAsks } from './tagged-name-asks.js';

const productId = 'winter_set';
const at = '2026-11-03T10:00:00Z';
function ask(id: string, text: string, extra: Partial<ShopEvent> = {}): ShopEvent {
  return { id, type: 'ask', productId, at, text, sessionId: 'visit_' + id, value: 0, experimentId: null, arm: null, ...extra };
}
function observation(id: string, text: string, extra: Partial<Message> = {}, topic: TagResult['topic'] = 'product_name_misleading') {
  const message = { id, text, productId, at, customerId: 'buyer_' + id, enquiryId: 'enquiry_' + id, ...extra };
  const tags = [{ messageId: id, productId, customerId: message.customerId, topic, confidence: 1 }];
  return { message, tags };
}

it('prefers tracking IDs and only joins unique replay turns on product, time and exact text', () => {
  const asks = [ask('live', 'Same question'), ask('other', 'Same question'),
    ask('replay', 'Can I leave my coat at home?'), ask('a', 'Duplicate ask'), ask('b', 'Duplicate ask'),
    ask('ambiguous', 'Duplicate message'), ask('next_day', 'Can I leave my coat at home?', { at: '2026-11-04T10:00:00Z' }),
    ask('unrelated', 'How much is it?'), ask('other_product', 'Same question', { productId: 'top' }),
    ask('experimental', 'Test visit', { experimentId: 'exp', arm: 'A' }), ask('baseline', 'Test message')];
  const messages = [observation('live', 'Same question'), observation('copy', 'Same question'),
    observation('buyer_ask', 'Can I leave my coat at home?', { at: '2026-11-03T18:00:00+08:00' }),
    observation('duplicate_ask', 'Duplicate ask'), observation('first', 'Duplicate message'),
    observation('second', 'Duplicate message', {}, 'none'), observation('neutral', 'How much is it?', {}, 'none'),
    observation('trial', 'Test visit'), observation('sim', 'Test message', { experimentId: 'exp', arm: 'B' })];
  const observations = new Map(messages.map(o => [o.message.id, o]));
  expect(taggedNameAsks(productId, asks, observations)).toEqual(new Set(['live', 'replay']));
});
