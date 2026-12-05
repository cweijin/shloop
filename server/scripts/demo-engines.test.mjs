import assert from 'node:assert/strict';
import test from 'node:test';
import { checkDemoPreflight, checkRequiredStages, demoModelSettings, settleDemoEngines } from './demo-engines.mjs';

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

test('required preflight verifies both reported model IDs and their successful probes', () => {
  const health = { mode: 'required', decisions: { ok: true, model: 'gpt-6-luna' }, astra: { ok: true, model: 'gpt-6.2-sol' } };
  assert.doesNotThrow(() => checkDemoPreflight(health, 'required', 'gpt-6.2-sol'));
  assert.throws(() => checkDemoPreflight(health, 'required'));
  const original = { ...health, astra: { ok: true, model: 'gpt-6.2-astra' } };
  assert.doesNotThrow(() => checkDemoPreflight(original, 'required'));
  assert.throws(() => checkDemoPreflight(original, 'required', 'gpt-6.2-sol'));
  assert.throws(() => checkDemoPreflight({ ...health, decisions: { ok: true, model: 'another-model' } }, 'required', 'gpt-6.2-sol'));
  assert.throws(() => checkDemoPreflight({ ...health, astra: { ...health.astra, ok: false } }, 'required', 'gpt-6.2-sol'));
});

test('empty intake waits for a scheduled retry and stops on an exhausted or unchanged failure', async () => {
  const healthy = { failures: 1, pending: 0, fallbacks: 0, modelFailedIssues: 0,
    stages: { tagging: {}, planning: { model_failed: 1 }, seller_rules: {}, lesson: {} } };
  const blocked = { ...healthy, modelFailedIssues: 1 };
  const issue = { status: 'model_failed', nextRetryAt: new Date(Date.now() + 30000).toISOString() };
  async function run(sequences, issues) {
    const counts = [...sequences], waits = [], posts = [];
    const result = await settleDemoEngines(async (path, body) => {
      if (path === '/agent/messages') { posts.push(body); return []; }
      if (path === '/agent/issues') return issues;
      assert.equal(path, '/agent/engines');
      return counts.shift() ?? blocked;
    }, 'required', async ms => { waits.push(ms); });
    return { result, waits, posts };
  }
  const { result, waits, posts } = await run([blocked, healthy], [issue]);
  assert.deepEqual(result, healthy);
  assert.deepEqual(posts, [[], []]);
  assert.equal(waits.length, 1);
  assert.ok(waits[0] > 0);
  await assert.rejects(run([blocked], [{ status: 'model_failed' }]), /without another scheduled retry/);
  await assert.rejects(run([blocked, blocked], [issue]), /without another scheduled retry/);
});
