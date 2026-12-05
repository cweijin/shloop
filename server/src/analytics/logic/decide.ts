import { EVALUATION_LOOKS, type Comparison, type Decision, type DecisionRule } from '../../contracts/index.js';

function probability(p: number | null) {
  return p === null ? 'unavailable' : p.toPrecision(4);
}

export function decide(c: Comparison, rule: DecisionRule): Decision {
  if (!(rule.alpha > 0 && rule.alpha < 1)) throw new RangeError('Decision alpha must be between zero and one');
  const alpha = rule.alpha / EVALUATION_LOOKS;
  const reasons: string[] = [];
  for (const g of c.guardrails ?? []) {
    if (g.pValue !== null && g.pValue < alpha) {
      const display = g.metric === 'revenuePerSession'
        ? (value: number) => 'RM' + value.toFixed(2)
        : (value: number) => (100 * value).toFixed(2) + '%';
      reasons.push(`${g.metric} guardrail breached (A ${display(g.a)}, B ${display(g.b)}, allowance ${display(g.allowance)}, one-sided p = ${probability(g.pValue)} < ${alpha}).`);
    }
  }
  if (reasons.length) return { outcome: 'demote', reasons };
  if (!c.primary || !c.guardrails) return { outcome: 'hold', reasons: ['Evaluation evidence is incomplete.'] };

  const { a, b, pValue } = c.primary;
  const evidence = `${c.metric} moved from ${(100 * a).toFixed(2)}% to ${(100 * b).toFixed(2)}% (two-sided p = ${probability(pValue)}, per-look alpha = ${alpha}).`;
  if (pValue === null || pValue >= alpha || a === b) return { outcome: 'hold', reasons: [evidence] };
  if (c.primary.method === 'exact_mcnemar' && Math.sign(b - a) !== Math.sign(c.b[c.metric] - c.a[c.metric])) {
    return { outcome: 'hold', reasons: [evidence, 'The matched pairs and the full cohort disagree on the direction of change.'] };
  }
  const improved = c.kind === 'clarity' ? b < a : b > a;
  return { outcome: improved ? 'promote' : 'demote', reasons: [evidence] };
}
