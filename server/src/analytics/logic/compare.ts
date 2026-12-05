import type { Arm, Comparison, GuardrailEvidence, PrimaryEvidence, ShopEvent, TestKind } from '../../contracts/index.js';
import { collectShoppers, shopperTotals, type Shopper } from './metrics.js';
import { matchTwins } from './paired.js';
import { exactMcNemar, normalUpperTail, pooledRateSE, twoProportionTest } from './stats.js';

interface Difference {
  a: number; b: number; se: number | null;
}

function binaryDifference(a: Shopper[], b: Shopper[], pairs: [Shopper, Shopper][], field: 'asked' | 'bought') {
  if (pairs.length >= 10) {
    const n = pairs.length;
    let both = 0, onlyA = 0, onlyB = 0;
    for (const [left, right] of pairs) {
      if (left[field] && right[field]) both++;
      else if (left[field]) onlyA++;
      else if (right[field]) onlyB++;
    }
    // Sample variance of the within-pair differences (-1, 0, +1), divided by n.
    const se = Math.sqrt(Math.max(0, onlyA + onlyB - (onlyA - onlyB) ** 2 / n) / (n * (n - 1)));
    return { a: (both + onlyA) / n, b: (both + onlyB) / n, se, method: 'exact_mcnemar' as const,
      pValue: exactMcNemar(onlyA, onlyB) };
  }
  const x = a.filter(s => s[field]).length, y = b.filter(s => s[field]).length;
  const se = a.length && b.length ? pooledRateSE(x, a.length, y, b.length) : null;
  return { a: a.length ? x / a.length : 0, b: b.length ? y / b.length : 0, se,
    method: 'two_proportion_z' as const, pValue: se ? twoProportionTest(x, a.length, y, b.length).pValue : null };
}

function revenueMean(shoppers: Shopper[]) {
  const n = shoppers.length;
  const mean = n ? shoppers.reduce((sum, s) => sum + s.revenueCents, 0) / (100 * n) : 0;
  const squares = shoppers.reduce((sum, s) => sum + (s.revenueCents / 100 - mean) ** 2, 0);
  return { mean, varianceOfMean: n > 1 ? squares / (n * (n - 1)) : null };
}

function guardrail(metric: GuardrailEvidence['metric'], diff: Difference, allowance: number,
  differencePValue: number | null): GuardrailEvidence {
  const harm = metric === 'questionRate' ? diff.b - diff.a : diff.a - diff.b;
  const rounding = Number.EPSILON * Math.max(Math.abs(diff.a), Math.abs(diff.b));
  const excess = Math.abs(harm - allowance) <= rounding ? 0 : harm - allowance;
  let pValue: number | null = null;
  if (diff.se !== null) {
    if (diff.se > 0) pValue = normalUpperTail(excess / diff.se);
    else pValue = excess > 0 ? 0 : excess < 0 ? 1 : 0.5;
  }
  return { metric, a: diff.a, b: diff.b, allowance, differencePValue, pValue };
}

export function compare(events: ShopEvent[], kind: TestKind, targets?: readonly string[]): Comparison {
  const finished = (arm: Arm) => collectShoppers(events.filter(e => e.arm === arm), kind, targets).filter(s => s.finished);
  const left = finished('A'), right = finished('B');
  const pairs = matchTwins(left, right);
  const clarity = kind === 'clarity';
  const metric = clarity ? 'questionRate' : 'cvr';
  const questions = binaryDifference(left, right, pairs, 'asked');
  const conversion = binaryDifference(left, right, pairs, 'bought');
  const { a, b, method, pValue } = clarity ? questions : conversion;
  const primary: PrimaryEvidence = { a, b, method, pValue, pairs: pairs.length, relativeChange: a ? (b - a) / a : null };

  const revenueA = revenueMean(left), revenueB = revenueMean(right);
  const se = revenueA.varianceOfMean === null || revenueB.varianceOfMean === null
    ? null : Math.sqrt(revenueA.varianceOfMean + revenueB.varianceOfMean);
  const gap = Math.abs(revenueB.mean - revenueA.mean);
  const differencePValue = se === null ? null : se > 0 ? 2 * normalUpperTail(gap / se) : Number(gap === 0);
  const revenue = guardrail('revenuePerSession', { a: revenueA.mean, b: revenueB.mean, se },
    0.02 * revenueA.mean, differencePValue);
  const binary = clarity ? guardrail('cvr', conversion, 0.02, conversion.pValue)
    : guardrail('questionRate', questions, 0.02, questions.pValue);

  return { kind, metric, a: { arm: 'A', ...shopperTotals(left) }, b: { arm: 'B', ...shopperTotals(right) },
    lift: primary.relativeChange ?? 0, pValue: pValue ?? 1, primary, guardrails: [binary, revenue] };
}
