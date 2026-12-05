import type { ShopEventInput } from '../../contracts/index.js';

export function parseEvent(input: unknown): { ok: ShopEventInput } | { error: string } {
  throw new Error('TODO(jing-min)');
}
