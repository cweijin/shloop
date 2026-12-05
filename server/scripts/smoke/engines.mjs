import assert from 'node:assert/strict';

function cost(attempts, price) {
  if (!price?.trim()) return null;
  const perAttempt = Number(price);
  assert.ok(Number.isFinite(perAttempt) && perAttempt >= 0, 'invalid per-attempt USD estimate');
  return attempts * perAttempt;
}

export async function engineEvidence(api, { hosted, trial, messages, history, preflight }) {
  const diagnostics = await api('/llm/diagnostics');
  const counts = await api('/experiments/' + trial.id + '/page-answers');
  const ids = new Set(messages.map(m => m.id));
  const tags = (await api('/agent/tags')).filter(t => ids.has(t.messageId));
  const engines = {};
  for (const name of ['decisions', 'codex', 'generic']) {
    const route = diagnostics.routes[name];
    assert.ok(route && Number.isInteger(route.calls) && Number.isInteger(route.attempts) &&
      Number.isInteger(route.succeeded) && Number.isInteger(route.failed), 'missing route counters for ' + name);
    assert.equal(preflight.routes[name].calls, 0, 'new process already has model calls');
    assert.equal(route.failed, 0, 'failed model calls on ' + name);
    if (hosted && name !== 'generic') {
      assert.ok(route.succeeded > 0 && route.model && Number.isFinite(route.latencyMs.p95), 'no successful hosted evidence for ' + name);
    } else assert.equal(route.calls, 0, 'unexpected model calls on ' + name);
    engines[name] = route;
  }
  assert.ok([counts.astra, counts.keyword, counts.generic, counts.failed].every(n => Number.isInteger(n) && n >= 0), 'missing experiment judgment counts');
  assert.equal(counts.failed, 0, 'page judgments failed');
  assert.equal(counts.generic, 0, 'page judgments used the generic engine');
  assert.equal(new Set(tags.map(t => t.messageId)).size, ids.size, 'missing tag evidence');
  assert.ok(history.length > 0 && history.some(h => h.lesson), 'missing agent attempt or lesson');
  const attribution = { tags: [...new Set(tags.map(t => t.by))], plans: [...new Set(history.map(h => h.planner))],
    validations: [...new Set(history.map(h => h.rulesCheckedBy))], lessons: [...new Set(history.flatMap(h => h.lesson ? [h.lesson.reviewedBy] : []))] };
  if (hosted) {
    const issues = await api('/agent/issues');
    assert.ok(!issues.some(i => i.status === 'model_failed') && !history.some(a => a.status === 'model_failed'),
      'agent reported a failed model stage');
    assert.ok(counts.astra > 0 && counts.keyword === 0, 'expected only Astra page judgments');
    assert.ok(attribution.tags.length === 1 && attribution.tags[0] === 'openai_decisions', 'missing Decisions tag evidence or unexpected fallback');
    assert.ok([attribution.plans, attribution.validations, attribution.lessons].every(list =>
      list.length === 1 && list[0] === 'codex_astra'), 'missing Astra stage evidence or unexpected fallback');
  } else assert.ok(counts.keyword > 0 && counts.astra === 0, 'expected only offline page judgments');
  const decisions = hosted ? cost(engines.decisions.attempts, process.env.SMOKE_DECISIONS_USD_PER_ATTEMPT) : 0;
  const codex = hosted ? cost(engines.codex.attempts, process.env.SMOKE_ASTRA_USD_PER_ATTEMPT) : 0;
  return { routes: engines, judgments: counts, attribution, costUsd: {
    charged: hosted ? null : 0, estimated: decisions === null || codex === null ? null : decisions + codex,
    basis: hosted ? 'No provider billing receipt. Optional estimates use caller-supplied per-attempt USD rates.' : 'Models disabled',
  } };
}
