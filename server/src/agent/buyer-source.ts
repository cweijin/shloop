import type { Message } from '../contracts/index.js';

export function isRealBuyer(m: Message): boolean {
  if (m.experimentId != null || m.arm != null) return false;
  // Tracking maps the generated shopper session to both the customer and enquiry IDs.
  return !(m.id.startsWith('event_') && m.customerId === m.enquiryId &&
    /^sim_(?:neg_)?\d+_\d+(?:_(?:left|right))?$/.test(m.enquiryId));
}
