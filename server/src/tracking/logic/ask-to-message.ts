import type { Message, ShopEvent } from '../../contracts/index.js';

export function askToMessage(e: ShopEvent): Message | null {
  if (e.type !== 'ask' || !e.text?.trim()) return null;
  return { id: e.id, enquiryId: e.sessionId, customerId: e.sessionId, productId: e.productId,
    text: e.text, at: e.at, experimentId: e.experimentId, arm: e.arm };
}
