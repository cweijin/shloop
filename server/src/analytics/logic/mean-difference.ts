import type { Shopper } from './metrics.js';
import { normalUpperTail } from './stats.js';

export function meanDifference(left: Shopper[], right: Shopper[], pairs: [Shopper, Shopper][],
  value: (shopper: Shopper) => number) {
  const mean = (arm: Shopper[]) => arm.length ? arm.reduce((sum, s) => sum + value(s), 0) / arm.length : 0;
  const a = mean(left), b = mean(right);
  if (left.length < 2 || right.length < 2) return { a, b, se: null, pValue: null };

  // Each independent shopper contributes a squared residual to the Welch variance.
  // Twins form one observation, so combine their signed contributions before squaring.
  const scores = new Map<Shopper, number>();
  const scaleA = Math.sqrt(left.length * (left.length - 1));
  const scaleB = Math.sqrt(right.length * (right.length - 1));
  for (const s of left) scores.set(s, (value(s) - a) / scaleA);
  for (const s of right) scores.set(s, (b - value(s)) / scaleB);
  for (const [first, twin] of pairs) {
    scores.set(first, scores.get(first)! + scores.get(twin)!);
    scores.delete(twin);
  }
  let variance = 0;
  for (const score of scores.values()) variance += score ** 2;
  const se = Math.sqrt(variance);
  const pValue = se > 0 ? 2 * normalUpperTail(Math.abs(b - a) / se) : Number(a === b);
  return { a, b, se, pValue };
}
