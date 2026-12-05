import { SHOP_EVENT_TYPES, type ShopEventInput, type ShopEventType } from '../../contracts/index.js';

const types = new Set<string>(SHOP_EVENT_TYPES);
function nonempty(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

export function parseEvent(input: unknown): { ok: ShopEventInput } | { error: string } {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { error: 'Expected a shop event' };
  const e = input as Record<string, unknown>;
  const sessionId = e.sessionId ?? e.buyerId;
  if (!nonempty(sessionId) || (e.buyerId !== undefined && e.buyerId !== sessionId)) {
    return { error: 'Expected one consistent sessionId or buyerId' };
  }
  if (e.simulated !== undefined && typeof e.simulated !== 'boolean') return { error: 'Invalid simulated flag' };
  if (e.pairId != null && !nonempty(e.pairId)) return { error: 'Invalid pairId' };
  if (!nonempty(e.type) || !types.has(e.type)) return { error: 'Unknown event type' };
  if (e.productId !== null && !nonempty(e.productId)) return { error: 'Invalid productId' };
  if (e.experimentId !== null && !nonempty(e.experimentId)) return { error: 'Invalid experimentId' };
  if (e.arm !== null && e.arm !== 'A' && e.arm !== 'B') return { error: 'Invalid arm' };
  if ((e.experimentId === null) !== (e.arm === null)) return { error: 'experimentId and arm must be set together' };
  if (typeof e.value !== 'number' || !Number.isFinite(e.value) || (e.type === 'buy' ? e.value <= 0 : e.value !== 0)) {
    return { error: 'Expected a positive purchase value or zero for other events' };
  }
  if (e.text !== undefined && typeof e.text !== 'string') return { error: 'Invalid text' };
  if (e.reason !== undefined && typeof e.reason !== 'string') return { error: 'Invalid reason' };
  if (e.at !== undefined && (!nonempty(e.at) || !Number.isFinite(Date.parse(e.at)))) return { error: 'Invalid at' };
  return { ok: { sessionId, type: e.type as ShopEventType, productId: e.productId, experimentId: e.experimentId,
    arm: e.arm, value: e.value, ...(e.simulated !== undefined && { simulated: e.simulated }), ...(e.pairId ? { pairId: e.pairId } : {}),
    ...(e.text !== undefined ? { text: e.text } : {}), ...(e.reason !== undefined ? { reason: e.reason } : {}),
    ...(e.at !== undefined ? { at: new Date(e.at).toISOString() } : {}) } };
}
