import assert from 'node:assert/strict';
import test from 'node:test';
import { checkRequiredStages, demoModelSettings } from './demo-engines.mjs';

test('a configured key forces required mode and a four-minute Codex timeout', () => {
  assert.deepEqual(demoModelSettings({ OPENAI_API_KEY: 'test', SHLOOP_MODEL_MODE: 'off', SHLOOP_CODEX_TIMEOUT_MS: '50' }),
    { SHLOOP_MODEL_MODE: 'required', SHLOOP_CODEX_TIMEOUT_MS: '240000' });
  assert.deepEqual(demoModelSettings({}), { SHLOOP_MODEL_MODE: 'off' });
  assert.throws(() => demoModelSettings({ SHLOOP_MODEL_MODE: 'required' }), /needs OPENAI_API_KEY/);
});

test('allows planning and seller checks to recover before the final gate', () => {
  const counts = { failures: 2, fallbacks: 0, pending: 0, modelFailedIssues: 1,
    stages: { tagging: {}, planning: { model_failed: 1 }, seller_rules: { model_failed: 1 }, lesson: {} } };
  assert.doesNotThrow(() => checkRequiredStages(counts));
  assert.throws(() => checkRequiredStages(counts, true));
  assert.doesNotThrow(() => checkRequiredStages({ ...counts, modelFailedIssues: 0 }, true));
  assert.throws(() => checkRequiredStages({ ...counts, modelFailedIssues: undefined }));
  assert.throws(() => checkRequiredStages({ ...counts, modelFailedIssues: 0, pending: 1 }, true));
  assert.throws(() => checkRequiredStages({ ...counts, fallbacks: 1 }));
  for (const stage of ['tagging', 'lesson']) assert.throws(() => checkRequiredStages({
    ...counts, failures: 3, stages: { ...counts.stages, [stage]: { model_failed: 1 } },
  }));
});
