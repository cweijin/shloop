import type { Diagnosis, Message, Product, Trigger } from '../../contracts/index.js';
import { matchingDetails } from './grounding.js';

export function diagnoseFromTemplate(trigger: Trigger, messages: Message[], product: Product | undefined): Diagnosis {
  const byId = new Map(messages.map(message => [message.id, message]));
  const evidence = [...new Set(trigger.messageIds)].flatMap(messageId => {
    const message = byId.get(messageId);
    return message?.text.trim() ? [{ messageId, quote: message.text }] : [];
  });
  const subject = product?.name ?? trigger.productId ?? 'the store';
  const detail = product ? matchingDetails(product, evidence.map(row => row.quote))[0] : undefined;
  const cause = {
    product_description_misleading: `Buyers are asking for ${detail?.key ?? 'a product detail'} that the description does not make clear.`,
    product_name_misleading: 'Buyers are unsure what the product name includes or describes.',
    bundle_swap: 'Buyers cannot tell which changes they can make when choosing the bundle.',
    bundle_offer: 'Buyers are asking to purchase catalog items together.',
    policy_misleading: 'Buyers need the merchant’s policy explained at the point of purchase.',
    none: 'No actionable issue was identified.',
  }[trigger.topic];
  return { id: `diagnosis_${trigger.id}`, triggerId: trigger.id, rootCause: `${subject}: ${cause}`, evidence };
}
