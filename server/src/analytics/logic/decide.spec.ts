import { expect, it } from 'vitest';
import { fixtures } from '../../contracts/fixture-data.js';
import { decide } from './decide.js';

it('requires a strictly significant primary p-value at the configured per-look alpha', () => {
  const rule = { alpha: 0.05, buyersPerArm: 100 };
  const primary = { method: 'two_proportion_z' as const, pairs: 0, a: 0.3, b: 0.2, relativeChange: -1 / 3 };
  for (const [pValue, outcome] of [[0.02499, 'promote'], [0.025, 'hold'], [0.04, 'hold']] as const) {
    const decision = decide({ ...fixtures.comparison, primary: { ...primary, pValue }, guardrails: [] }, rule);
    expect(decision.outcome).toBe(outcome);
    expect(decision.reasons[0]).toContain('30.00%');
  }
});
