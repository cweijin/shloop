import type { Shopper } from './metrics.js';
import { normalUpperTail } from './stats.js';

export function meanDifference(left: Shopper[], right: Shopper[], pairs: [Shopper, Shopper][],
  value: (shopper: Shopper) => number, controlWeight = 1) {
  const mean = (arm: Shopper[]) => arm.length ? arm.reduce((sum, s) => sum + value(s), 0) / arm.length : 0;
  const a = mean(left), b = mean(right);
  if (left.length < 2 || right.length < 2) return { a, b, harmSE: null, pValue: null };

  const scaleA = Math.sqrt(left.length * (left.length - 1));
  const scaleB = Math.sqrt(right.length * (right.length - 1));
  const scoreA = (shopper: Shopper) => (value(shopper) - a) / scaleA;
  const scoreB = (shopper: Shopper) => (value(shopper) - b) / scaleB;
  let rawVariance = 0, harmVariance = 0;
  function addScores(control: number, treatment: number) {
    rawVariance += (control - treatment) ** 2;
    harmVariance += (controlWeight * control - treatment) ** 2;
  }
  // Combine twins before squaring. Each unmatched shopper contributes independently.
  const paired = new Set(pairs.flat());
  for (const [first, twin] of pairs) addScores(scoreA(first), scoreB(twin));
  for (const shopper of left) if (!paired.has(shopper)) addScores(scoreA(shopper), 0);
  for (const shopper of right) if (!paired.has(shopper)) addScores(0, scoreB(shopper));

  const rawSE = Math.sqrt(rawVariance);
  const pValue = rawSE > 0 ? 2 * normalUpperTail(Math.abs(b - a) / rawSE) : Number(a === b);
  return { a, b, harmSE: Math.sqrt(harmVariance), pValue };
}
