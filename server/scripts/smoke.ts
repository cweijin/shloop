import { access, mkdtemp, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import type {
  Evaluation, Experiment, Message, Product, Proposal, Rules, ShopEventInput, Store, StoreVersion,
  StoreView, TagResult, Trigger, Verdict
} from '../src/contracts/index.js';
import { astraModel, decisionsModel as luna } from '../src/common/engine-config.js';
import { environment, traffic as shopperCli } from './smoke/processes.mjs';
import { estimatedCost, validUsage, type Counters } from './smoke/metrics.js';
import { check, CheckFailed, finishReport, freePort, TestServer } from './smoke/runtime.js';

type Engine = { by: string; model: string | null; latencyMs: number };
type Tag = TagResult & Engine;
type StageName = 'tagging' | 'planning' | 'seller_rules' | 'lesson';
type Engines = { mode: string; pending: number; failures: number; fallbacks: number; stages: Record<StageName, Record<string, number>> };
interface Models {
  mode: string; decisions: { ok: boolean; latencyMs: number; model: string };
  astra: { ok: boolean; latencyMs: number; model: string; cliVersion: string | null }
}
interface Trial extends Experiment { judging?: { astra: number; keywords: number; failures: number } }
interface Attempt {
  proposal: Proposal; verdict: Verdict; experimentId?: string; evaluations?: Evaluation[]; planner?: string; rulesCheckedBy?: string;
  engines?: { planning?: Engine; seller_rules?: Engine };
  lesson?: {
    experimentId: string; publishedVersionId?: string; takeaway?: string; decision: { outcome: string };
    reviewedBy?: string; model?: string | null; latencyMs?: number; reviewPending?: boolean;
    calibration?: { predictedA: number; predictedB: number; measuredA: number; measuredB: number }
  };
}
type Parked = { trigger: Trigger; status: string; engines?: Attempt['engines'] };
type Stage = { id: string; status: 'PASS' | 'FAIL' | 'WARN'; elapsedMs: number; detail: string };

const root = resolve(import.meta.dirname, '../..');
const focus = 'thermal_top';
const focusKey = focus + '/product_description_misleading';
const key = (t: Pick<Trigger, 'productId' | 'topic'>) => t.productId + '/' + t.topic;
const stages = Array.from({ length: 21 }, (_, i) => 'S' + (i + 1));
const hostedStages = Array.from({ length: 6 }, (_, i) => 'M' + (i + 1));
const jsonFile = async <T>(path: string): Promise<T> => JSON.parse(await readFile(path, 'utf8')) as T;
const latency = (ms: unknown) => typeof ms === 'number' && Number.isFinite(ms) && ms >= 0;

async function run() {
  const { values } = parseArgs({
    options: {
      pack: { type: 'string', default: 'winter' }, hosted: { type: 'boolean' },
      keep: { type: 'boolean' }, stress: { type: 'boolean' }, help: { type: 'boolean' }
    }
  });
  if (values.help) {
    console.log('Build first with npm run build -w server. Run npm run smoke or npm run smoke:hosted with\n' +
      '--pack winter|winter_demo (default winter), --stress for 3,000 extra visits, or --keep to retain state.\n' +
      'Every run retains its JSON report. Cost estimates use optional account rates and provider token counts.');
    return;
  }
  const pack = values.pack;
  check(pack === 'winter' || pack === 'winter_demo', 'Expected --pack winter or winter_demo');
  const envPath = join(root, '.env');
  if (existsSync(envPath)) process.loadEnvFile(envPath);
  const astra = astraModel();
  const mode = values.hosted ? 'required' : 'off';
  const state = await mkdtemp(join(tmpdir(), 'shloop-smoke-'));
  const server = new TestServer(root, state, await freePort(), pack, mode);
  const shopperEnv = environment(pack, state, !!values.hosted);
  const start = Date.now();
  const results: Stage[] = [];
  let counters: Counters | undefined;
  let models: Models | undefined;
  const dir = join(root, 'data/packs', pack);
  const expected = new Set([focusKey, ...(pack === 'winter_demo' ? [
    'head_to_toe/product_name_misleading', 'thermal_duo/bundle_swap', 'thermal_long_johns/bundle_offer'] : [])]);
  const history = () => server.json<Attempt[]>('/agent/history');
  const trials = () => server.json<Trial[]>('/experiments');
  const engines = () => server.json<Engines>('/agent/engines');
  const versions = () => server.json<StoreVersion[]>('/store/versions');
  const store = () => server.json<StoreView>('/store');
  const tags = () => server.json<Tag[]>('/agent/tags');
  const issues = () => server.json<Parked[]>('/agent/issues');
  const receipt: Record<string, unknown> = {};
  function print(row: Stage) {
    results.push(row);
    console.log(row.status + ' ' + row.id + ' (' + row.elapsedMs + ' ms) ' + row.detail);
  }
  async function stage(id: string, task: () => Promise<string | { warning: string }>) {
    const begin = Date.now();
    try {
      const outcome = await task();
      print({
        id, status: typeof outcome === 'string' ? 'PASS' : 'WARN', elapsedMs: Date.now() - begin,
        detail: typeof outcome === 'string' ? outcome : outcome.warning
      });
    } catch (error) {
      // A provider or transport error may contain customer or credential data. Only our own fixed diagnostics leave this process.
      const detail = error instanceof CheckFailed ? error.message : 'Operation failed (' +
        (error instanceof TypeError ? 'transport_or_response' : 'runtime_error') + ')';
      print({ id, status: 'FAIL', elapsedMs: Date.now() - begin, detail });
      throw new CheckFailed('A required smoke stage failed');
    }
  }
  async function quiet() {
    const deadline = Date.now() + 300_000;
    while (Date.now() < deadline) {
      const e = await engines();
      check(e.mode === mode && Number.isInteger(e.pending) && Number.isInteger(e.failures), 'Missing current engine status');
      check(e.failures === 0, 'An agent stage recorded model_failed');
      if (e.pending === 0) return e;
      await delay(120);
    }
    throw new CheckFailed('Agent stages did not settle before the deadline');
  }
  async function feed(source: 'all' | 'buyers') {
    const ids = new Set<string>();
    let after = '';
    while (true) {
      const page = await server.json<{ message: Message }[]>('/agent/questions?source=' + source + '&limit=200' +
        (after ? '&after=' + encodeURIComponent(after) : ''));
      for (const { message } of page) { check(!ids.has(message.id), 'Question cursor returned a duplicate'); ids.add(message.id); }
      if (page.length < 200) return ids;
      after = page[page.length - 1].message.id;
    }
  }
  const traffic = (seed: number, buyers: number, aimed: boolean, twins: boolean) =>
    shopperCli({ origin: server.api }, shopperEnv, { seed, buyers, aimed, twins, batch: 100 });
  try {
    const messages = await jsonFile<Message[]>(join(dir, 'messages.json'));
    const ids = new Set(messages.map(m => m.id));
    check(ids.size === messages.length && ids.size > 0, 'Invalid public pack message IDs');
    let original: StoreView, treatment: StoreView, trial: Trial, row: Attempt, published: StoreVersion;
    let rows: Attempt[] = [];
    await stage('S1', async () => {
      try { await access(join(root, 'server/dist/main.js')); } catch { throw new CheckFailed('Build server first: npm run build -w server'); }
      await server.start();
      models = await server.json<Models>('/system/models');
      check(models.mode === mode && models.decisions.model === luna && models.astra.model === astra, 'Preflight returned unexpected engines or mode');
      check(models.decisions.ok === !!values.hosted && models.astra.ok === !!values.hosted, 'Preflight did not prove both requested routes');
      if (values.hosted) check(!!models.astra.cliVersion && latency(models.decisions.latencyMs) && latency(models.astra.latencyMs),
        'Preflight missing CLI version or engine timings');
      return 'Built server and model preflight (' + mode + ')';
    });
    await stage('S2', async () => {
      original = await store();
      const products = await jsonFile<Product[]>(join(dir, 'products.json')), shop = await jsonFile<Store>(join(dir, 'store.json'));
      check(original.versionId === 'v0' && isDeepStrictEqual(original.store, shop) && isDeepStrictEqual(original.products, products) &&
        isDeepStrictEqual(original.policies, await jsonFile(join(dir, 'policies.json'))), 'Store does not match public pack at v0');
      return pack + ' at v0, ' + products.length + ' products';
    });
    await stage('S3', async () => {
      let historical = 0;
      if (pack === 'winter_demo') {
        // Replay ask rows are the very same public chats. The message endpoint ingests them once, with their original identities.
        const lines = await readFile(join(root, 'data/replay/winter_demo/events.jsonl'), 'utf8');
        const events = lines.trim().split('\n').map(line => JSON.parse(line) as ShopEventInput).filter(e => e.type !== 'ask');
        const reply = await server.json<{ accepted: unknown[]; rejected: unknown[] }>('/tracking/events', events);
        check(reply.accepted.length === events.length && reply.rejected.length === 0, 'Historical baseline was partially rejected');
        historical = events.length;
      }
      const warm = await traffic(0, 200, true, false);
      check(warm.visits === 200 && (await history()).length === 0 && (await issues()).length === 0,
        'Independent baseline traffic was incomplete or opened an issue');
      await server.json('/agent/messages', messages);
      return messages.length + ' buyer messages accepted after ' + historical + ' historical events and 200 independent seed-0 visits';
    });
    await stage('S4', async () => {
      const packTags = (await tags()).filter(t => ids.has(t.messageId));
      check(packTags.length === ids.size && new Set(packTags.map(t => t.messageId)).size === ids.size, 'Each input must have exactly one tag');
      return packTags.length + ' pack messages tagged';
    });
    await stage('S5', async () => {
      await quiet();
      rows = await history();
      const observed = new Set([...rows.map(r => r.proposal.trigger), ...(await issues()).map(i => i.trigger)].map(key));
      check(isDeepStrictEqual(observed, expected), 'Triggered issues differ from the expected product/topic set');
      return [...observed].sort().join(', ');
    });
    await stage('S6', async () => {
      const trigger = rows.find(r => key(r.proposal.trigger) === focusKey)?.proposal.trigger;
      check(trigger, 'No measurable focus attempt');
      const evidence = new Set(trigger.messageIds);
      check([...evidence].every(id => ids.has(id)), 'Trigger contains a shopper-generated message');
      const buyers = new Set(messages.filter(m => evidence.has(m.id)).map(m => m.customerId));
      check(buyers.size >= 5 && trigger.customers === buyers.size, 'Focus trigger lacks five distinct identified buyers');
      return buyers.size + ' distinct buyers in focus trigger';
    });
    function legitimate(attempts: Attempt[], parked: Parked[]) {
      for (const t of [...attempts.map(r => r.proposal.trigger), ...parked.map(p => p.trigger)]) {
        check(expected.has(key(t)) && t.messageIds.length > 0 && t.messageIds.every(id => ids.has(id)), 'Unexpected issue or simulated trigger evidence');
      }
      check(attempts.every(r => r.proposal.patches.length > 0), 'Empty patch attempt');
    }
    await stage('S7', async () => { legitimate(rows, await issues()); return rows.length + ' grounded attempts on buyer-opened issues'; });
    let nextSeed = 1;
    await stage('S8', async () => {
      const assigned = (await trials()).find(t => key(t.proposal.trigger) === focusKey && t.proposal.attempt === 1);
      check(assigned, 'The first focus proposal did not enter the experiment queue');
      treatment = await server.json<StoreView>('/experiments/' + encodeURIComponent(assigned.id) + '/store?arm=B');
      const result = await traffic(nextSeed++, 100, true, true);
      trial = (await trials()).find(t => t.id === assigned.id)!;
      check(result.visits === 200 && trial && trial.finished.A > 0 && trial.finished.B > 0, 'Aimed twins did not enter both arms');
      return 'Seed 1, first trial, ' + trial.finished.A + ' A / ' + trial.finished.B + ' B finished';
    });
    await stage('S9', async () => {
      while (!trial.finishedAt && nextSeed <= 6) {
        await traffic(nextSeed++, 100, true, true);
        trial = await server.json<Trial>('/experiments/' + encodeURIComponent(trial.id));
      }
      const look = trial.evaluations?.find(l => l.final), cmp = look?.comparison, primary = cmp?.primary;
      check(trial.status === 'promoted' && trial.decision?.outcome === 'promote' && look && cmp && primary && primary.pValue !== null &&
        primary.pValue < look.alpha && cmp.metric === 'questionRate' && cmp.b.questionRate < cmp.a.questionRate,
        'Shared evaluator did not promote the first focus attempt on a significant measured question-rate improvement');
      receipt.comparison = {
        seedThrough: nextSeed - 1, look: look.look, alpha: look.alpha, method: primary.method,
        a: cmp.a.questionRate, b: cmp.b.questionRate, sessionsA: cmp.a.sessions, sessionsB: cmp.b.sessions, p: primary.pValue
      };
      return 'Question rate A ' + (100 * cmp.a.questionRate).toFixed(2) + '% → B ' + (100 * cmp.b.questionRate).toFixed(2) + '%, p=' + primary.pValue;
    });
    await stage('S10', async () => {
      await quiet();
      rows = await history();
      const found = rows.find(r => r.experimentId === trial.id);
      check(found && found.evaluations?.length && found.evaluations.length === trial.evaluations?.length &&
        found.evaluations.every((e, i) => e.look === trial.evaluations![i].look && e.final === trial.evaluations![i].final &&
          isDeepStrictEqual(e.comparison, trial.evaluations![i].comparison) && isDeepStrictEqual(e.decision, trial.evaluations![i].decision)),
        'Recorded looks do not match the shared evaluator');
      row = found; return found.evaluations.length + ' frozen looks in agent history';
    });
    await stage('S11', async () => {
      const wins = (await versions()).filter(v => v.reason === 'experiment ' + trial.id + ' promoted');
      check(wins.length === 1 && (await store()).versionId === wins[0].id, 'Winner is missing or duplicated in live versions');
      published = wins[0]; return 'Published ' + published.id;
    });
    await stage('S12', async () => {
      const live = await store();
      check(isDeepStrictEqual(live.products, treatment.products) && isDeepStrictEqual(live.policies, treatment.policies),
        'Published products or policies differ from the tested treatment');
      const page = live.products.find(p => p.id === focus), before = original.products.find(p => p.id === focus);
      const patch = row.proposal.patches.find(p => p.type === 'update_content' && p.productId === focus && p.payload.field === 'description');
      check(patch?.type === 'update_content' && before && page && page.description === patch.payload.value && page.description.startsWith(before.description),
        'Live description does not match the proposed catalog edit');
      const added = page.description.slice(before.description.length).trim();
      const facts = Object.entries(before.facts).filter(([k, v]) => k !== 'sku' && v.trim() && added.includes(v.trim()));
      let residue = added;
      for (const [, fact] of facts.sort((a, b) => b[1].length - a[1].length)) residue = residue.replaceAll(fact.trim(), '');
      check(facts.length > 0 && /^[\s.!?]*$/.test(residue), 'Added description contains text outside the catalog facts');
      receipt.addedFacts = facts.map(([k]) => k); return 'Published catalog facts: ' + facts.map(([k]) => k).join(', ');
    });
    await stage('S13', async () => {
      const lesson = row.lesson;
      check(lesson && lesson.publishedVersionId === published.id && lesson.experimentId === trial.id && lesson.decision.outcome === 'promote' &&
        !!lesson.takeaway?.trim() && !lesson.reviewPending, 'Final lesson does not link the winner and store version');
      receipt.lesson = { experimentId: trial.id, publishedVersionId: published.id, reviewedBy: lesson.reviewedBy,
        model: lesson.model, latencyMs: lesson.latencyMs, takeaway: lesson.takeaway, calibration: lesson.calibration };
      return 'Saved final lesson linked to ' + published.id;
    });
    await stage('S14', async () => {
      const rules = await jsonFile<Rules>(join(dir, 'rules.json'));
      check(rows.every(r => r.verdict.status === 'pass' && r.verdict.violations.length === 0), 'An attempt failed seller validation');
      for (const r of rows) for (const patch of r.proposal.patches) {
        const text = JSON.stringify(patch.payload).toLowerCase();
        check(!rules.bannedClaims.some(b => text.includes(b.toLowerCase())), 'Proposed patch contains a banned claim');
      }
      return 'Seller verdicts pass; no banned claims in patch payloads';
    });
    await stage('S15', async () => { const all = await feed('all'); check(messages.every(m => all.has(m.id)), 'Missing pack message in questions feed'); return all.size + ' unique observations'; });
    await stage('S16', async () => { const buyers = await feed('buyers'); check(isDeepStrictEqual(buyers, ids), 'Buyer feed differs from the exact real-buyer message IDs'); return buyers.size + ' real-buyer messages'; });
    await stage('S17', async () => {
      const signature = async () => ({ attempts: (await history()).map(r => r.proposal.id).sort(), trials: (await trials()).map(t => t.id).sort(), tags: (await tags()).length });
      const before = await signature(); await server.json('/agent/messages', messages); await quiet();
      check(isDeepStrictEqual(before, await signature()), 'Identical intake created new attempt, trial, or tag');
      return 'Re-ingest preserved attempt, trial and tag identities';
    });
    await stage('S18', async () => { check((await server.response('/agent/messages', { messages: [] })).status === 400, 'Invalid message body was not rejected with 400'); return 'Invalid ingestion returned HTTP 400'; });
    if (values.stress) await stage('S19', async () => {
      const result = await traffic(700, 3000, false, false); await quiet();
      const actual = await history(); legitimate(actual, await issues());
      check(result.visits === 3000, 'Spread run did not finish 3,000 visits');
      check((await trials()).every(t => expected.has(key(t.proposal.trigger)) && t.proposal.trigger.messageIds.every(id => ids.has(id))), 'Stress traffic created an unrequested trial');
      check(isDeepStrictEqual(await feed('buyers'), ids), 'Stress traffic entered buyer feed');
      return '3,000 spread visits, zero simulated triggers or empty attempts';
    });
    if (values.hosted) {
      const totals = await quiet();
      rows = await history();
      const parked = await issues();
      const by = (r: Engine | undefined) => r?.by === 'codex_astra' && r.model === astra && latency(r.latencyMs);
      const stageCounts = (s: StageName, expectedBy: string, minimum: number, allowedOther?: string) => {
        const entries = totals.stages[s];
        check(entries && Number.isInteger(entries[expectedBy] ?? 0) && (entries[expectedBy] ?? 0) >= minimum, 'Missing successful hosted stage evidence: ' + s);
        check(Object.entries(entries).every(([engine, n]) => n === 0 || engine === expectedBy || engine === allowedOther), 'Unapproved engine in ' + s);
      };
      await stage('M1', async () => {
        const all = await tags(), real = all.filter(t => ids.has(t.messageId));
        check(real.length === ids.size && new Set(real.map(t => t.messageId)).size === ids.size &&
          real.every(t => t.by === 'openai_decisions' && t.model === luna && latency(t.latencyMs)) &&
          all.filter(t => !ids.has(t.messageId)).every(t => t.by === 'test_traffic'), 'Missing Decisions receipt or incorrectly attributed test traffic');
        stageCounts('tagging', 'openai_decisions', ids.size, 'test_traffic');
        check(totals.stages.tagging.openai_decisions === ids.size, 'Decisions tag count differs from the unique buyer message count');
        return real.length + ' Decisions-tagged buyer messages';
      });
      await stage('M2', async () => {
        check(rows.length > 0 && rows.every(r => r.planner === 'codex_astra' && by(r.engines?.planning)) &&
          parked.every(i => ['exhausted', 'not_measurable'].includes(i.status) && by(i.engines?.planning)),
          'Missing hosted planner provenance on a trial or parked issue');
        stageCounts('planning', 'codex_astra', rows.length + parked.length); return 'Astra planner receipts, including parked plans';
      });
      await stage('M3', async () => {
        const rules = await jsonFile<Rules>(join(dir, 'rules.json'));
        const written = !!rules.merchantNotes?.trim();
        const noCheck = (r: Engine | undefined) => r?.by === 'not_applicable' && r.model === null && latency(r.latencyMs);
        const valid = written ? by : noCheck;
        const evaluated = parked.filter(i => i.status === 'not_measurable');
        const exhausted = parked.filter(i => i.status === 'exhausted');
        check(rows.every(r => r.rulesCheckedBy === (written ? 'codex_astra' : 'not_applicable') && valid(r.engines?.seller_rules)) &&
          evaluated.every(i => valid(i.engines?.seller_rules)) &&
          exhausted.every(i => !i.engines?.seller_rules || noCheck(i.engines.seller_rules)),
          'Seller-rule provenance differs from the instructions or the stage reached');
        const expectedBy = written ? 'codex_astra' : 'not_applicable';
        stageCounts('seller_rules', expectedBy, rows.length + evaluated.length, 'not_applicable');
        if (written) check((totals.stages.seller_rules.not_applicable ?? 0) <= exhausted.length,
          'Seller-rule stage was skipped on a proposed change with written instructions');
        return written ? 'Written seller instructions checked through Astra' : 'No written seller instructions in this pack';
      });
      await stage('M4', async () => {
        const lessons = rows.flatMap(r => r.lesson ? [r.lesson] : []);
        check(lessons.length > 0 && lessons.every(l => l.reviewedBy === 'codex_astra' && l.model === astra && latency(l.latencyMs) && l.calibration &&
          Number.isFinite(l.calibration.predictedA) && Number.isFinite(l.calibration.predictedB) &&
          Number.isFinite(l.calibration.measuredA) && Number.isFinite(l.calibration.measuredB)), 'Missing Astra lesson attribution or forecast calibration');
        stageCounts('lesson', 'codex_astra', lessons.length);
        receipt.calibration = row.lesson?.calibration; return lessons.length + ' calibrated Astra lessons';
      });
      await stage('M5', async () => {
        const all = await trials(), focusTrial = all.find(t => t.id === trial.id);
        check(focusTrial?.judging && focusTrial.judging.astra > 0 && all.every(t => t.judging && Number.isInteger(t.judging.astra) && t.judging.astra >= 0 && t.judging.keywords === 0 && t.judging.failures === 0), 'Missing or non-Astra page judgment');
        receipt.judging = focusTrial.judging; return focusTrial.judging.astra + ' focus Astra page judgments, zero keyword judgments and failures';
      });
      await stage('M6', async () => {
        counters = await server.json<Counters>('/system/models/counters');
        check(totals.mode === 'required' && totals.fallbacks === 0 && totals.failures === 0 && totals.pending === 0, 'A failed or fallback agent stage was recorded');
        check(counters.decisions.model === luna && counters.astra.model === astra && [counters.decisions, counters.astra].every(r =>
          [r.calls, r.successes, r.failures, r.retries].every(n => Number.isInteger(n) && n >= 0) && r.successes > 1 && r.failures === r.retries && validUsage(r) &&
          r.calls === r.successes + r.failures &&
          latency(r.p50Ms) && latency(r.p95Ms)), 'Hosted route counters do not prove real model work after preflight');
        check(counters.decisions.successes === ids.size + 1, 'Decisions successes differ from the preflight plus one per buyer message');
        receipt.agentEngines = totals; return 'No agent fallbacks or failed hosted stages';
      });
    }
    counters ??= await server.json<Counters>('/system/models/counters');
    await stage('S20', async () => {
      check(server.errorLines === 0, 'ERROR lines seen in server logs');
      if (mode === 'off') check(counters && [counters.astra, counters.decisions].every(r =>
        r.calls === 0 && r.successes === 0 && r.failures === 0 && r.retries === 0 &&
        validUsage(r) && r.usage!.inputTokens === 0 && r.usage!.outputTokens === 0), 'Offline run recorded model activity or lacks counters');
      return 'Zero ERROR lines' + (mode === 'off' ? ', zero model calls' : '');
    });
    await stage('S21', async () => {
      const before = await store();
      const durable = (await server.response('/store/versions')).headers.get('x-shloop-store-durable') === '1';
      await server.stop(); await server.start(); await quiet();
      check(server.errorLines === 0, 'Server logged ERROR at shutdown or restart');
      const after = await store(), saved = await versions();
      const past = (await history()).find(a => a.proposal.id === row.proposal.id);
      check(past?.lesson?.publishedVersionId === published.id && isDeepStrictEqual(past.evaluations, row.evaluations) &&
        isDeepStrictEqual(past.lesson, row.lesson), 'Agent lost or changed the final lesson and evaluation after restart');
      if (isDeepStrictEqual(after, before) && saved.some(v => v.id === published.id)) {
        return 'Published page, version and lesson survived the restart';
      }
      check(!durable && process.env.SHLOOP_EXPECT_DURABLE_STORE !== '1' && after.versionId === 'v0' && saved.length === 0,
        'Published page or store versions changed across restart');
      return { warning: 'Legacy store restarted at v0 with empty history (#56); the agent retained the final lesson' };
    });
  } catch (err) {
    if (!(err instanceof CheckFailed && results.some(r => r.status === 'FAIL'))) {
      print({ id: 'RUN', status: 'FAIL', elapsedMs: 0, detail: 'Smoke setup, transport or receipt collection failed' });
    }
  } finally {
    if (!counters) {
      try { counters = await server.json<Counters>('/system/models/counters'); } catch { /* Failed startup may have no measurements. */ }
    }
    await server.stop();
    const requested = [...stages.filter(id => id !== 'S19' || values.stress), ...(values.hosted ? hostedStages : [])];
    for (const id of requested) if (!results.some(r => r.id === id)) print({ id, status: 'FAIL', elapsedMs: 0, detail: 'Blocked by an earlier failure' });
    const wallMs = Date.now() - start;
    const cost = estimatedCost(counters);
    for (const [route, r] of Object.entries(counters ?? {})) {
      console.log(route + ': ' + r.calls + ' attempts, ' + r.failures + ' failed attempts, ' + r.retries +
        ' retries, p50 ' + r.p50Ms + ' ms, p95 ' + r.p95Ms + ' ms');
    }
    console.log('Estimated model cost: ' + cost); console.log('Wall time: ' + wallMs + ' ms');
    await finishReport(state, !!values.keep, { pack, mode, stress: !!values.stress, wallMs, cost, models, counters, receipt, stages: results });
  }
  if (results.some(r => r.status === 'FAIL')) process.exitCode = 1;
}
run().catch(() => { console.error('Smoke could not initialize or finalize its report'); process.exitCode = 1; });
