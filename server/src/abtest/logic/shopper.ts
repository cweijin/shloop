import type { Product, ShopEventInput } from '../../contracts/index.js';

export interface Need {
  id: string;
  keywords: string[];
  question: string;
}

export function simulateShopper(
  sessionId: string,
  product: Product,
  need: Need,
  rand: () => number,
): ShopEventInput[] {
  throw new Error('TODO(jing-min)');
}
