import { expect, it } from 'vitest';
import { type Arm, type ShopEvent } from '../../contracts/index.js';
import { compare } from './compare.js';
import { decide } from './decide.js';

const rule = { buyersPerArm: 100, alpha: 0.05 };
function traffic(arm: Arm, n: number, asks: number, buys: number, price = 10, paired = false): ShopEvent[] {
  const events: ShopEvent[] = [];
  for (let i = 0; i < n; i++) {
    const base = { experimentId: 'exp', arm, sessionId: arm + i, productId: 'hat',
      at: '2026-12-05T00:00:00Z', pairId: paired ? 'pair_' + i : undefined };
    if (i < asks) events.push({ ...base, id: 'ask_' + base.sessionId, type: 'ask', value: 0 });
    events.push({ ...base, id: 'end_' + base.sessionId, type: i < buys ? 'buy' : 'leave', value: i < buys ? price : 0 });
  }
  return events;
}

it('compares only finished shoppers and asks relevant to the patch', () => {
  const a = traffic('A', 300, 40, 60), b = traffic('B', 300, 5, 60);
  const ask = { ...b[0], type: 'ask' as const, value: 0 };
  const extras = [{ ...ask, sessionId: 'B80', productId: 'unrelated' },
    { ...ask, sessionId: 'B81', reason: 'unclear:bundle_price' }, { ...ask, sessionId: 'unfinished' }];
  const result = compare([...a, ...b, ...extras], 'clarity', ['hat']);
  expect(result.a.askers).toBe(40);
  expect(result.b).toMatchObject({ buyers: 60, sessions: 300, askers: 5 });
  expect(result.lift).toBeCloseTo(-0.875);
  expect(result.primary?.pValue).toBeCloseTo(5.79903036e-8, 14);
  expect(decide(result, rule).outcome).toBe('promote');
  expect(compare([...b, ...extras], 'conversion', ['hat']).b.askers).toBe(6);
  expect(compare([...b, ...extras], 'clarity', ['*']).b.askers).toBe(6);
});

it('uses unambiguous pairs at ten pairs and holds when the paired and full-cohort directions conflict', () => {
  const a = traffic('A', 11, 11, 0, 10, true), b = traffic('B', 11, 0, 0, 10, true);
  const extras = [...traffic('A', 100, 0, 0), ...traffic('B', 100, 100, 0)]
    .map(e => ({ ...e, sessionId: 'unmatched_' + e.sessionId }));
  const result = compare([...a, ...b, ...extras], 'clarity');
  expect(result.a.questionRate).toBeLessThan(result.b.questionRate);
  expect(result.primary).toMatchObject({ method: 'exact_mcnemar', pairs: 11, a: 1, b: 0, pValue: 2 ** -10 });
  expect(decide(result, rule).outcome).toBe('hold');
  const duplicates = b.slice(0, 2).map(e => ({ ...e, sessionId: 'extra_' + e.sessionId }));
  const ten = compare([...a, ...b, duplicates[0]], 'clarity');
  expect(ten.primary).toMatchObject({ method: 'exact_mcnemar', pairs: 10 });
  const nine = compare([...a, ...b, ...duplicates], 'clarity');
  expect(nine.primary).toMatchObject({ method: 'two_proportion_z', pairs: 9 });
});

it('demotes a significant regression and holds a test with no primary observations', () => {
  const a = traffic('A', 300, 5, 60), b = traffic('B', 300, 40, 60);
  expect(decide(compare([...a, ...b], 'clarity'), rule).outcome).toBe('demote');
  const noAsks = compare([...a, ...b].filter(e => e.type !== 'ask'), 'clarity');
  expect(noAsks.primary?.pValue).toBeNull();
  expect(decide(noAsks, rule).outcome).toBe('hold');
});

it('tests guardrail harm beyond the allowed margin with one-sided probabilities', () => {
  const small = compare([...traffic('A', 100, 40, 20), ...traffic('B', 100, 0, 15)], 'clarity');
  expect(small.guardrails?.[0].pValue).toBeCloseTo(0.2883230065395949, 12);
  expect(small.guardrails?.[0].differencePValue).toBeCloseTo(0.3521204356347228, 12);
  const revenueTest = small.guardrails?.find(g => g.metric === 'revenuePerSession');
  expect(revenueTest?.differencePValue).toBeCloseTo(0.35349546432760115, 12);
  expect(revenueTest?.pValue).toBeCloseTo(0.19666218645461211, 12);
  expect(decide(small, rule).outcome).toBe('promote');
  const harm = compare([...traffic('A', 300, 40, 60), ...traffic('B', 300, 0, 30)], 'clarity');
  expect(harm.guardrails?.[0].pValue).toBeCloseTo(0.003034986181011646, 12);
  expect(decide(harm, rule).reasons.join(' ')).toContain('cvr guardrail breached');
  const bundle = compare([...traffic('A', 300, 0, 60, 100), ...traffic('B', 300, 0, 120, 10)], 'conversion');
  const revenue = bundle.guardrails?.find(g => g.metric === 'revenuePerSession');
  expect(revenue).toMatchObject({ a: 20, b: 4, allowance: 0.4 });
  expect(revenue!.pValue!).toBeLessThan(1e-9);
  expect(decide(bundle, rule)).toMatchObject({ outcome: 'demote', reasons: [expect.stringContaining('revenuePerSession')] });
  const asks = compare([...traffic('A', 300, 0, 60), ...traffic('B', 300, 60, 120)], 'conversion');
  expect(decide(asks, rule).reasons.join(' ')).toContain('questionRate guardrail breached');
});

it('holds precisely at the constant revenue allowance and detects deterministic harm beyond it', () => {
  const a = traffic('A', 100, 0, 100, 50);
  for (const [price, p] of [[49, 0.5], [48.99, 0]]) {
    const result = compare([...a, ...traffic('B', 100, 0, 100, price)], 'conversion');
    expect(result.guardrails?.find(g => g.metric === 'revenuePerSession')?.pValue).toBe(p);
  }
});

it('uses all finished shoppers for conversion harm even when the primary test has ten matched pairs', () => {
  const matched = [...traffic('A', 10, 10, 10, 10, true), ...traffic('B', 10, 0, 10, 30, true)];
  const unmatched = [...traffic('A', 90, 0, 80, 10), ...traffic('B', 90, 0, 20, 30)]
    .map(event => ({ ...event, sessionId: 'single_' + event.sessionId }));
  const result = compare([...matched, ...unmatched], 'clarity');
  expect(result.primary).toMatchObject({ method: 'exact_mcnemar', pairs: 10, a: 1, b: 0 });
  expect(result.guardrails?.[0]).toMatchObject({ metric: 'cvr', a: 0.9, b: 0.3 });
  // Ten twin clusters and 180 singletons give variance 28.6 / (100 * 99).
  expect(result.guardrails![0].pValue! / 1.897727114616273e-27).toBeCloseTo(1, 10);
  expect(result.guardrails?.[1]).toMatchObject({ a: 9, b: 9 });
  expect(decide(result, rule)).toMatchObject({ outcome: 'demote', reasons: [expect.stringContaining('cvr')] });
});

it('uses within-pair revenue differences for twins and Welch uncertainty for independent shoppers', () => {
  const events = [...traffic('A', 100, 20, 50, 100, true), ...traffic('B', 100, 0, 50, 90, true)];
  const paired = compare(events, 'clarity');
  const independent = compare(events.map(event => ({ ...event, pairId: undefined })), 'clarity');
  const revenue = paired.guardrails?.[1];
  expect(revenue).toMatchObject({ metric: 'revenuePerSession', a: 50, b: 45, allowance: 1 });
  // Fifty differences of RM10 and fifty of RM0 give SE = 5 / sqrt(99).
  expect(revenue!.pValue! / 8.608953819262711e-16).toBeCloseTo(1, 10);
  expect(revenue!.differencePValue! / 2.525017662402763e-23).toBeCloseTo(1, 10);
  expect(decide(paired, rule)).toMatchObject({ outcome: 'demote', reasons: [expect.stringContaining('revenuePerSession')] });
  expect(independent.guardrails?.[1].pValue).toBeCloseTo(0.2770409284175833, 12);
  expect(decide(independent, rule).outcome).toBe('promote');
});
