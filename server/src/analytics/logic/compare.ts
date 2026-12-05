import type { Arm, Comparison, GuardrailEvidence, PrimaryEvidence, ShopEvent, TestKind } from '../../contracts/index.js';
import { collectShoppers, shopperTotals, type Shopper } from './metrics.js';
import { meanDifference } from './mean-difference.js';
import { matchTwins } from './paired.js';
import { exactMcNemar, normalUpperTail, pooledRateSE, twoProportionTest } from './stats.js';

const REVENUE_ALLOWANCE_FRACTION = 0.02;

interface Difference {
  a: number; b: number; harmSE: number | null; pValue: number | null;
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
    return { a: (both + onlyA) / n, b: (both + onlyB) / n, harmSE: se, method: 'exact_mcnemar' as const,
      pValue: exactMcNemar(onlyA, onlyB) };
  }
  const x = a.filter(s => s[field]).length, y = b.filter(s => s[field]).length;
  const se = a.length && b.length ? pooledRateSE(x, a.length, y, b.length) : null;
  return { a: a.length ? x / a.length : 0, b: b.length ? y / b.length : 0, harmSE: se,
    method: 'two_proportion_z' as const, pValue: se ? twoProportionTest(x, a.length, y, b.length).pValue : null };
}

function revenueDifference(left: Shopper[], right: Shopper[], pairs: [Shopper, Shopper][]): Difference {
  const { a, b, harmSE, pValue } = meanDifference(left, right, pairs, shopper => shopper.revenueCents,
    1 - REVENUE_ALLOWANCE_FRACTION);
  return { a: a / 100, b: b / 100, harmSE: harmSE === null ? null : harmSE / 100, pValue };
}

function guardrail(metric: GuardrailEvidence['metric'], diff: Difference, allowance: number): GuardrailEvidence {
  const harm = metric === 'questionRate' ? diff.b - diff.a : diff.a - diff.b;
  const rounding = Number.EPSILON * Math.max(Math.abs(diff.a), Math.abs(diff.b));
  const excess = Math.abs(harm - allowance) <= rounding ? 0 : harm - allowance;
  let pValue: number | null = null;
  if (diff.harmSE !== null) {
    if (diff.harmSE > 0) pValue = normalUpperTail(excess / diff.harmSE);
    else pValue = excess > 0 ? 0 : excess < 0 ? 1 : 0.5;
  }
  return { metric, a: diff.a, b: diff.b, allowance, differencePValue: diff.pValue, pValue };
}

export function compare(events: ShopEvent[], kind: TestKind, targets?: readonly string[]): Comparison {
  const finished = (arm: Arm) => collectShoppers(events.filter(e => e.arm === arm), kind, targets).filter(s => s.finished);
  const left = finished('A'), right = finished('B');
  const pairs = matchTwins(left, right);
  const clarity = kind === 'clarity';
  const metric = clarity ? 'questionRate' : 'cvr';
  const { a, b, method, pValue } = binaryDifference(left, right, pairs, clarity ? 'asked' : 'bought');
  const primary: PrimaryEvidence = { a, b, method, pValue, pairs: pairs.length, relativeChange: a ? (b - a) / a : null };

  const guardField = clarity ? 'bought' : 'asked';
  const mixed = pairs.length > 0 && (pairs.length < left.length || pairs.length < right.length);
  const rates = mixed ? meanDifference(left, right, pairs, s => Number(s[guardField]))
    : binaryDifference(left, right, pairs, guardField);
  const binary = guardrail(clarity ? 'cvr' : 'questionRate', rates, 0.02);
  const spend = revenueDifference(left, right, pairs);
  const revenue = guardrail('revenuePerSession', spend, REVENUE_ALLOWANCE_FRACTION * spend.a);

  return { kind, metric, a: { arm: 'A', ...shopperTotals(left) }, b: { arm: 'B', ...shopperTotals(right) },
    lift: primary.relativeChange ?? 0, pValue: pValue ?? 1, primary, guardrails: [binary, revenue] };
}
