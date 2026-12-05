import assert from 'node:assert/strict';
import { test } from 'node:test';
import { environment } from './processes.mjs';
import { engineEvidence, hostedCostRates } from './engines.mjs';

function fixture() {
  const routes = Object.fromEntries(['decisions', 'codex', 'generic'].map(name => {
    const calls = name === 'generic' ? 0 : 2;
    return [name, { model: name, calls, attempts: calls, failed: 0, succeeded: calls, latencyMs: { p95: 4 } }];
  }));
  const responses = {
    '/llm/diagnostics': { routes }, '/experiments/id/page-answers': { astra: 2, keyword: 0, generic: 0, failed: 0 },
    '/agent/tags': [{ messageId: 'message', by: 'openai_decisions' }], '/agent/issues': [],
  };
  const args = { hosted: true, rates: { decisions: 0.25, codex: 0.75 }, trial: { id: 'id' }, messages: [{ id: 'message' }],
    history: [{ planner: 'codex_astra', rulesCheckedBy: 'codex_astra', lesson: { reviewedBy: 'codex_astra' } }],
    preflight: { routes: Object.fromEntries(Object.keys(routes).map(name => [name, { calls: 0 }])) } };
  return { routes, responses, args, run: () => engineEvidence(async path => responses[path], args) };
}

test('strict smoke requires attributable decisions, plans, validation, judgment and lesson', async () => {
  const { run } = fixture();
  const result = await run();
  assert.equal(result.judgments.astra, 2);
  assert.equal(result.costUsd.charged, null);
  assert.equal(result.costUsd.estimated, 2);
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


test('cost preflight requires an explicit finite nonnegative rate for each hosted engine', () => {
  const valid = { SMOKE_DECISIONS_USD_PER_ATTEMPT: '0', SMOKE_ASTRA_USD_PER_ATTEMPT: '0.2' };
  assert.deepEqual(hostedCostRates(valid), { decisions: 0, codex: 0.2 });
  for (const key of Object.keys(valid)) {
    for (const invalid of [undefined, ' ', '-1', 'Infinity', 'unknown']) {
      assert.throws(() => hostedCostRates({ ...valid, [key]: invalid }));
    }
  }
});

test('the requested smoke mode wins over inherited mode selectors', () => {
  const names = ['SHLOOP_MODEL_MODE', 'SHLOOP_LLM_MODE'];
  const original = names.map(name => process.env[name]);
  try {
    for (const hosted of [true, false]) {
      for (const name of names) process.env[name] = hosted ? 'off' : 'required';
      const env = environment('winter', 'unused', hosted);
      assert.ok(names.every(name => env[name] === (hosted ? 'required' : 'off')));
      if (!hosted) assert.equal(env.OPENAI_API_KEY, '');
    }
  } finally {
    names.forEach((name, i) => {
      if (original[i] === undefined) delete process.env[name];
      else process.env[name] = original[i];
    });
  }
});
