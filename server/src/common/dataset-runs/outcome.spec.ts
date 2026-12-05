import { expect, it } from 'vitest';
import { hasPermanentStageFailure, runOutcome } from './outcome.js';

const counters = { mode: 'required', failures: 14, fallbacks: 0, pending: 0, modelFailedIssues: 0,
  stages: { planning: { model_failed: 12 }, seller_rules: { model_failed: 2 } } };

it('completes after the failed issues recover, keeping their historical counts', () => {
  expect(hasPermanentStageFailure(counters)).toBe(false);
  expect(runOutcome(true, false, counters, [], 0).complete).toBe(true);
  expect(hasPermanentStageFailure({ ...counters, failures: 15 })).toBe(true);
  expect(hasPermanentStageFailure({ ...counters, modelFailedIssues: undefined })).toBe(true);
  expect(runOutcome(true, true, counters, [], 0).complete).toBe(false);
});

it('explains remaining seller-rule and shopper failures even with complete tags', () => {
  const issues = [{ status: 'model_failed', failure: { stage: 'seller_rules', errorClass: 'rate_limit' } }];
  const result = runOutcome(true, false, counters, issues, 1);
  expect(result.complete).toBe(false);
  expect(result.detail).toContain('1 failed A/B test');
  expect(result.detail).toContain('seller-rule (rate limit)');
});
