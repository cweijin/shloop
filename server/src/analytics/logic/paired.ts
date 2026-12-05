import type { Shopper } from './metrics.js';

function uniqueTwins(shoppers: Shopper[]) {
  const twins = new Map<string, Shopper | null>();
  for (const shopper of shoppers) {
    if (shopper.pairId) twins.set(shopper.pairId, twins.has(shopper.pairId) ? null : shopper);
  }
  return twins;
}

export function matchTwins(a: Shopper[], b: Shopper[]): [Shopper, Shopper][] {
  const right = uniqueTwins(b);
  const pairs: [Shopper, Shopper][] = [];
  for (const [id, left] of uniqueTwins(a)) {
    const twin = right.get(id);
    if (left && twin) pairs.push([left, twin]);
  }
  return pairs;
}
