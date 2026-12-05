import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { environment, root, startServer, traffic } from './smoke/processes.mjs';
import { engineEvidence, hostedCostRates } from './smoke/engines.mjs';

const { values } = parseArgs({ options: {
  pack: { type: 'string', multiple: true }, hosted: { type: 'boolean' },
  keep: { type: 'boolean' }, stress: { type: 'boolean' }, help: { type: 'boolean' },
} });
if (values.help) {
  console.log(`npm run smoke:split-packs -- [--pack winter_train|winter_test|winter_demo|winter_expanded] [--keep] [--stress]
npm run smoke:split-packs:hosted -- [same options]

Build the server first with npm run build -w server. These checks include experiment recovery.
By default each command runs winter_train and winter_test in separate temporary directories.
--keep saves state and the JSON report in the displayed directory. --stress increases each
seeded cohort and submits up to eight conversation batches concurrently. Hosted runs require
the configured Decisions and Astra engines. Their diagnostics expose attempts, timing and
models. Before a hosted run, set SMOKE_DECISIONS_USD_PER_ATTEMPT and SMOKE_ASTRA_USD_PER_ATTEMPT
to your estimated unit costs. The report distinguishes estimates from invoiced usage.`);
  process.exit(0);
}
const packs = values.pack || ['winter_train', 'winter_test'];
const supported = ['winter_train', 'winter_test', 'winter_demo', 'winter_expanded'];
if (packs.some(pack => !supported.includes(pack))) throw new Error('Unknown winter pack');

for (const pack of packs) {
  const state = await mkdtemp(join(tmpdir(), 'shloop-smoke-' + pack + '-'));
  const env = environment(pack, state, values.hosted);
  const report = { pack, mode: env.SHLOOP_MODEL_MODE, seed: { baseline: 42, trial: 43 }, checks: [] };
  const started = performance.now();
  let server;
  const api = (...args) => server.request(...args);
  async function check(name, run) {
    const start = performance.now();
    try {
      const evidence = await run();
      report.checks.push({ name, passed: true, ms: Math.round(performance.now() - start), evidence });
      return evidence;
    } catch (err) {
      // Never serialize compared API objects, model output, environment values or child logs.
      const reason = err.code === 'ERR_ASSERTION' ? err.message.split('\n')[0] : String(err.message).split('\n')[0];
      report.checks.push({ name, passed: false, ms: Math.round(performance.now() - start), reason });
      err.smokeCheckRecorded = true;
      throw err;
    }
  }

  try {
    const rates = values.hosted ? await check('hosted cost estimate inputs', () => hostedCostRates(env)) : undefined;
    await check('boot isolated built API', async () => { server = await startServer(env); });
    const catalog = await api('/store');
    const products = JSON.parse(await readFile(join(root, 'data/packs', pack, 'products.json'), 'utf8'));
    await check('clean pack catalog', async () => {
      assert.deepEqual(catalog.products, products, 'live products differ from the selected pack');
      assert.equal((await api('/experiments')).length, 0, 'new state already has experiments');
      return { versionId: catalog.versionId, productCount: products.length };
    });
    let preflight;
    await check('engine preflight', async () => {
      preflight = await api('/llm/diagnostics');
      assert.equal(preflight.preflight.mode, env.SHLOOP_MODEL_MODE, 'unexpected model mode');
      if (values.hosted) assert.ok(preflight.preflight.keyAvailable && preflight.preflight.codexAvailable, 'hosted engines unavailable');
      return preflight.preflight;
    }).catch(err => { if (values.hosted) throw err; });
    await check('invalid HTTP inputs', async () => {
      await api('/experiments/assign', { buyers: [{}] }, 400);
      await api('/agent/messages', {}, 400);
      const result = await api('/tracking/events', [{ type: 'not_an_event' }]);
      assert.equal(result.rejected.length, 1, 'invalid event was accepted');
    });
    await check('independent baseline shoppers', async () => {
      const cohort = await traffic(server, env, { buyers: values.stress ? 600 : 200, seed: 42 });
      assert.ok(cohort.visits > 0 && cohort.asks > 0 && cohort.buys > 0, 'baseline lacks visits, questions or sales');
      assert.equal((await api('/experiments')).length, 0, 'simulated demand started a buyer trial');
      return cohort;
    });
    const messages = JSON.parse(await readFile(join(root, 'data/packs', pack, 'messages.json'), 'utf8'))
      .filter(m => m.productId === 'thermal_top').sort((a, b) => a.at.localeCompare(b.at))
      .slice(0, values.stress ? 100 : 24);
    await check('real buyer intake and repeat submission', async () => {
      assert.ok(new Set(messages.map(m => m.customerId)).size >= 5, 'pack lacks five distinct buyers');
      // Keep turns of the same conversation together during concurrent intake.
      const groups = new Map();
      for (const m of messages) {
        if (!groups.has(m.enquiryId)) groups.set(m.enquiryId, []);
        groups.get(m.enquiryId).push(m);
      }
      const batches = Array.from({ length: values.stress ? 8 : 1 }, () => []);
      [...groups.values()].forEach((group, index) => batches[index % batches.length].push(...group));
      await Promise.all(batches.filter(batch => batch.length).map(batch => api('/agent/messages', batch)));
      const before = await api('/agent/tags');
      const topics = await api('/agent/topics');
      const submissions = Array.from({ length: values.stress ? 8 : 1 }, () => api('/agent/messages', messages));
      await Promise.all(submissions);
      assert.deepEqual(await api('/agent/topics'), topics, 'repeat intake changed issue counts');
      assert.deepEqual(await api('/agent/tags'), before, 'repeat intake changed tags');
      const ids = new Set(messages.map(m => m.id));
      const tags = before.filter(t => ids.has(t.messageId));
      assert.equal(new Set(tags.map(t => t.messageId)).size, ids.size, 'missing buyer classifications');
      return { buyerTurns: messages.length, distinctCustomers: new Set(messages.map(m => m.customerId)).size, tagCount: tags.length };
    });
    await check('buyer feed contains only real input', async () => {
      const feed = await api('/agent/questions?source=buyers&limit=1000');
      const ids = new Set(messages.map(m => m.id));
      assert.equal(feed.length, ids.size, 'buyer feed includes simulator traffic or omits submitted buyers');
      assert.ok(feed.every(row => ids.has(row.message.id)), 'unrecognized turn in buyer feed');
      return { buyerTurns: feed.length };
    }).catch(() => {});
    // Intake can finish before the planner has enrolled the trial.
    const planDeadline = Date.now() + 300_000;
    while ((await api('/agent/engines')).pending > 0) {
      assert.ok(Date.now() < planDeadline, 'planning deadline exceeded');
      await delay(120);
    }
    let testedView;
    const trial = await check('validated proposal and A/B pages', async () => {
      const trial = (await api('/experiments')).find(x => x.status === 'running' && x.proposal.trigger.productId === 'thermal_top');
      assert.ok(trial, 'agent did not start a thermal top experiment');
      const [control, treatment] = await Promise.all(['A', 'B'].map(arm => api('/experiments/' + trial.id + '/store?arm=' + arm)));
      assert.notDeepEqual(treatment.products, control.products, 'A and B have identical products');
      testedView = treatment;
      return { id: trial.id, proposalId: trial.proposal.id, controlVersionId: trial.controlVersionId };
    });
    await check('paired shopper CLI and duplicate visits', async () => {
      const options = { buyers: values.stress ? 400 : 200, seed: 43, twins: true };
      const cohort = await traffic(server, env, options);
      const replay = await traffic(server, env, options);
      assert.equal(cohort.visits, options.buyers * 2, 'incomplete paired cohort');
      assert.equal(replay.visits, 0, 'replay added visits');
      assert.ok(replay.skippedEvents > 0, 'no replay deduplication evidence');
      return { ...cohort, duplicateEventsSkipped: replay.skippedEvents };
    });
    const verdict = await check('shared evaluator promotion', async () => {
      const experiment = await api('/experiments/' + trial.id);
      const final = experiment.evaluations?.find(e => e.final);
      assert.ok(final?.decision.outcome === 'promote' && experiment.status === 'promoted', 'shared evaluator did not promote this trial');
      assert.ok(final.comparison.primary && final.comparison.guardrails?.length, 'missing paired metrics or guardrails');
      return { id: experiment.id, finished: experiment.finished, look: final.look, primary: final.comparison.primary,
        metric: final.comparison.metric, guardrails: final.comparison.guardrails };
    });
    const live = await api('/store');
    const versions = await api('/store/versions');
    let history, attempt;
    const reviewDeadline = Date.now() + (values.hosted ? 120_000 : 2_000);
    do {
      history = await api('/agent/history');
      attempt = history.find(a => a.proposal.id === trial.proposalId);
      if (attempt?.lesson?.takeaway && (!values.hosted || !attempt.lesson.reviewPending)) break;
      await delay(100);
    } while (Date.now() < reviewDeadline);
    await check('published catalog and linked lesson', async () => {
      const published = versions.find(v => v.reason === 'experiment ' + trial.id + ' promoted');
      assert.ok(published && published.id === live.versionId, 'promotion is missing from the live catalog');
      assert.deepEqual(live.products, testedView.products, 'published products differ from the tested treatment');
      assert.deepEqual(live.policies, testedView.policies, 'published policies differ from the tested treatment');
      assert.ok(attempt?.lesson?.publishedVersionId === published.id && attempt.lesson.experimentId === trial.id, 'lesson does not resolve to the published version');
      assert.equal(attempt.lesson.decision.outcome, 'promote', 'lesson outcome differs from evaluator');
      assert.ok(attempt.lesson.takeaway && attempt.measurement, 'missing reviewed lesson or prediction');
      if (values.hosted) assert.ok(!attempt.lesson.reviewPending && attempt.lesson.reviewedBy === 'codex_astra', 'missing completed Astra lesson review');
      return { versionId: live.versionId, proposalId: trial.proposalId, experimentId: verdict.id,
        baselineRate: attempt.measurement.baselineRate, predictedRate: attempt.measurement.predictedRate, measured: [verdict.primary.a, verdict.primary.b] };
    });
    await check('engine counters and costs', () => engineEvidence(api, { hosted: values.hosted, trial, messages, history, preflight, rates }))
      .catch(() => {});
    await check('restart same state directory', async () => {
      await server.stop();
      server = await startServer(env);
    });
    await check('restore published catalog', async () => {
      assert.deepEqual(await api('/store'), live, 'catalog differs after restart');
      assert.deepEqual(await api('/store/versions'), versions, 'version history differs after restart');
      return { versionId: live.versionId };
    }).catch(() => {});
    await check('restore terminal experiment', async () => {
      const recovered = await api('/experiments/' + trial.id);
      assert.ok(recovered.status === 'promoted' && recovered.proposal.id === trial.proposalId && recovered.evaluations?.some(e => e.final), 'terminal experiment missing after restart');
      return { experimentId: recovered.id };
    }).catch(() => {});
    await check('restore and deduplicate agent lesson', async () => {
      await api('/agent/messages', messages);
      const restoredHistory = await api('/agent/history');
      assert.equal(restoredHistory.length, history.length, 'repeat submission after restart created an attempt');
      const restored = restoredHistory.find(a => a.proposal.id === trial.proposalId);
      assert.deepEqual(restored?.lesson, attempt.lesson, 'agent lesson differs after restart');
      return { versionId: live.versionId, experimentId: trial.id };
    });
  } catch (err) {
    if (!err.smokeCheckRecorded) report.checks.push({ name: 'read smoke evidence', passed: false, reason: 'Required API or pack evidence unavailable' });
  } finally {
    await server?.stop();
    report.durationMs = Math.round(performance.now() - started);
    report.passed = report.checks.every(c => c.passed);
    if (values.keep) {
      report.stateDirectory = state;
      await writeFile(join(state, 'smoke-report.json'), JSON.stringify(report, null, 2));
    } else await rm(state, { recursive: true, force: true });
    console.log(JSON.stringify(report, null, 2));
    if (!report.passed) process.exitCode = 1;
  }
}
