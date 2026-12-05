import assert from 'node:assert/strict';
import { test } from 'node:test';
import { engineEvidence } from './engines.mjs';

function fixture() {
  const routes = Object.fromEntries(['decisions', 'codex', 'generic'].map(name => {
    const calls = name === 'generic' ? 0 : 2;
    return [name, { model: name, calls, attempts: calls, failed: 0, succeeded: calls, latencyMs: { p95: 4 } }];
  }));
  const responses = {
    '/llm/diagnostics': { routes }, '/experiments/id/page-answers': { astra: 2, keyword: 0, generic: 0, failed: 0 },
    '/agent/tags': [{ messageId: 'message', by: 'openai_decisions' }], '/agent/issues': [],
  };
  const args = { hosted: true, trial: { id: 'id' }, messages: [{ id: 'message' }],
    history: [{ planner: 'codex_astra', rulesCheckedBy: 'codex_astra', lesson: { reviewedBy: 'codex_astra' } }],
    preflight: { routes: Object.fromEntries(Object.keys(routes).map(name => [name, { calls: 0 }])) } };
  return { routes, responses, args, run: () => engineEvidence(async path => responses[path], args) };
}

test('strict smoke requires attributable decisions, plans, validation, judgment and lesson', async () => {
  const { run } = fixture();
  const result = await run();
  assert.equal(result.judgments.astra, 2);
  assert.equal(result.costUsd.charged, null);
});

test('each fallback, missing receipt and failed stage independently fails a strict run', async () => {
  const corruptions = [
    f => { f.responses['/agent/tags'] = []; },
    f => { f.args.history[0].planner = 'catalog'; },
    f => { f.args.history[0].rulesCheckedBy = 'catalog_after_error'; },
    f => { f.args.history[0].lesson = {}; },
    f => { f.responses['/experiments/id/page-answers'].keyword++; },
    f => { f.responses['/experiments/id/page-answers'].generic++; },
    f => { f.responses['/experiments/id/page-answers'].failed++; },
    f => { f.routes.codex.failed++; },
    f => { f.responses['/agent/issues'].push({ status: 'model_failed' }); },
  ];
  for (const corrupt of corruptions) {
    const f = fixture();
    corrupt(f);
    await assert.rejects(f.run);
  }
});
