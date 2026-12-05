import 'reflect-metadata';
import { Test, type TestingModule } from '@nestjs/testing';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AppModule } from '../app.module.js';
import { LlmService } from '../common/llm.service.js';
import { AnalyticsApi, CURRENT_TOPICS, ShopEventStore, StoreApi, type Arm, type ShopEventInput } from '../contracts/index.js';
import { AgentMemory } from './agent-memory.js';
import { AgentService } from './agent.service.js';

interface RoutedRequest { route: 'decisions' | 'codex'; schema?: { properties: Record<string, unknown> } }
const takeaway = 'The measured variant had fewer questions. Keep the catalog warmth guidance visible.';
let sellerVeto = false;
async function respond(_system: string, input: string, options?: RoutedRequest): Promise<Record<string, unknown>> {
  if (options?.route === 'decisions') return { topic: 'product_description_misleading', productId: 'thermal_top', confidence: 0.97 };
  if (options?.route !== 'codex') throw new Error('Unexpected model route');
  const properties = options.schema?.properties ?? {};
  if ('index' in properties) return { index: 0, facts: [{ key: 'warmth', messageIds: JSON.parse(input).evidence.map((e: { messageId: string }) => e.messageId) }], rootCause: 'Buyers need warmth details.', hypothesis: 'Visible guidance should reduce questions.' };
  if ('assessments' in properties) {
    const instructions: string[] = JSON.parse(input).instructions;
    return { assessments: instructions.map(instruction => ({ instruction, allowed: !(sellerVeto && instruction === 'Use the listed prices.') })) };
  }
  if ('takeaway' in properties) return { takeaway };
  throw new Error('Unexpected Codex schema');
}
const json = vi.fn(respond);
let app: TestingModule;
let dir: string;
let agent: AgentService;
const buyers = Array.from({ length: 5 }, (_, i) => ({
  id: 'question_' + i, customerId: 'buyer_' + i, enquiryId: 'enquiry_' + i, productId: 'thermal_top',
  text: 'How warm is this top?', at: '2026-12-05T00:00:00Z',
}));

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'shloop-hosted-routing-'));
  vi.stubEnv('SHLOOP_STATE_DIR', dir);
  vi.stubEnv('SHLOOP_PACK', 'winter_demo');
  vi.stubEnv('SHLOOP_THRESHOLD', '5');
  vi.stubEnv('SHLOOP_BUYERS_PER_ARM', '10');
  sellerVeto = false;
  json.mockReset().mockImplementation(respond);
  app = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(LlmService)
    .useValue({ enabled: true, agentRoutes: true, json }).compile();
  await app.init();
  agent = app.get(AgentService);
  const baseline: ShopEventInput[] = [];
  for (let i = 0; i < 10; i++) {
    const visit = { sessionId: 'baseline_' + i, productId: 'thermal_top', experimentId: null, arm: null, value: 0 };
    baseline.push({ ...visit, type: 'ask' }, { ...visit, type: 'leave' });
  }
  expect(app.get(ShopEventStore).append(baseline).rejected).toEqual([]);
});
afterEach(async () => {
  await app.close();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

async function evaluateWinner() {
  const experimentId = agent.history()[0].experimentId;
  if (!experimentId) throw new Error('Expected a running experiment');
  const events: ShopEventInput[] = [];
  for (let i = 0; i < 10; i++) {
    for (const arm of ['A', 'B'] as Arm[]) {
      const visit = { sessionId: 'visit_' + arm + i, productId: 'thermal_top', experimentId, arm, pairId: 'pair_' + i, value: 0 };
      if (arm === 'A') events.push({ ...visit, type: 'ask' });
      events.push({ ...visit, type: 'leave' });
    }
  }
  const decide = vi.spyOn(app.get(AnalyticsApi), 'decide');
  expect(app.get(ShopEventStore).append(events).rejected).toEqual([]);
  await agent.ingest([]);
  expect(decide).toHaveBeenCalledTimes(1);
  const decision = decide.mock.results[0].value;
  expect(decision?.outcome).toBe('promote');
  expect(agent.history()[0].lesson?.decision).toEqual(decision);
}

const strictObject = (properties: Record<string, unknown>) =>
  ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });

it('routes classification to Decisions and planning, every written rule, and the final lesson to schema-constrained Codex', async () => {
  await agent.ingest(buyers);
  expect(agent.tags()).toHaveLength(5);
  for (const tag of agent.tags()) expect(tag).toMatchObject({ by: 'openai_decisions' });
  expect(agent.history()[0]).toMatchObject({ planner: 'codex_astra', rulesCheckedBy: 'codex_astra', verdict: { status: 'pass' } });
  await evaluateWinner();
  expect(agent.history()[0].lesson).toMatchObject({ reviewedBy: 'codex_astra', takeaway });

  const [tag, plan, seller, review] = json.mock.calls;
  expect(json.mock.calls).toHaveLength(4);
  expect(tag[2]).toEqual({ route: 'decisions' });
  for (const topic of CURRENT_TOPICS) expect(tag[0]).toContain(topic);
  expect(tag[0]).not.toMatch(/bundle_swap|policy_misleading/);
  expect(JSON.parse(tag[1]).latest.text).toBe(buyers[0].text);
  expect(plan[2]).toMatchObject({ route: 'codex', schema: strictObject({
    index: { type: 'integer' }, rootCause: { type: 'string' }, hypothesis: { type: 'string' },
    facts: { type: 'array', items: strictObject({ key: { type: 'string' }, messageIds: { type: 'array', items: { type: 'string' } } }) },
  }) });
  expect(seller[2]).toMatchObject({ route: 'codex', schema: strictObject({
    assessments: { type: 'array', items: strictObject({ instruction: { type: 'string' }, allowed: { type: 'boolean' } }) },
  }) });
  expect(JSON.parse(seller[1]).instructions).toEqual([
    'Use the listed prices.', 'The only Thermal Duo colour swap is the second top from charcoal to navy with zero surcharge.',
    'Describe layering without a temperature guarantee.',
  ]);
  expect(review[2]).toMatchObject({ route: 'codex', schema: strictObject({ takeaway: { type: 'string' } }) });
  expect(JSON.parse(review[1]).lesson.decision).toEqual(agent.history()[0].lesson?.decision);
});

it.each(['written instruction', 'banned claim'] as const)('retains a seller veto from a %s', async reason => {
  if (reason === 'written instruction') sellerVeto = true;
  else {
    const store = app.get(StoreApi);
    vi.spyOn(store, 'rules').mockReturnValue({ ...store.rules(), bannedClaims: ['base layer'] });
  }
  await agent.ingest(buyers);
  const [row] = agent.history();
  expect(row).toMatchObject({ rulesCheckedBy: 'codex_astra', verdict: { status: 'fail' } });
  const violation = reason === 'written instruction' ? 'Seller rule did not pass: Use the listed prices.' : 'Banned claim: base layer.';
  expect(row.verdict.violations).toContain(violation);
  expect(row.experimentId).toBeUndefined();
  expect(row.lesson).toBeUndefined();
});

it('records each fallback honestly when both hosted routes are unavailable', async () => {
  json.mockRejectedValue(new Error('Hosted route unavailable'));
  await agent.ingest(buyers);
  expect(agent.tags()).toHaveLength(5);
  for (const tag of agent.tags()) expect(tag).toMatchObject({ by: 'keywords_after_error' });
  expect(agent.history()[0]).toMatchObject({ planner: 'catalog_after_error', rulesCheckedBy: 'catalog_after_error', verdict: { status: 'pass' } });
  await evaluateWinner();
  const lesson = agent.history()[0].lesson!;
  expect(lesson.reviewedBy).toBe('metrics_after_error');
  expect(lesson.takeaway).toBe(lesson.decision.reasons.join(' '));
});

it('runs each required buyer classification on Decisions and preserves receipts and measured calibration', async () => {
  vi.stubEnv('SHLOOP_MODEL_MODE', 'required');
  vi.stubEnv('SHLOOP_ASTRA_MODEL', 'fixture-astra');
  await agent.ingest(buyers);
  const tags = agent.tags();
  expect(tags).toHaveLength(5);
  for (const tag of tags) expect(tag).toMatchObject({
    by: 'openai_decisions', model: 'gpt-6-luna', latencyMs: expect.any(Number),
  });
  const [row] = agent.history();
  const astra = { by: 'codex_astra', model: 'fixture-astra', latencyMs: expect.any(Number) };
  expect(row.engines).toMatchObject({ planning: astra, seller_rules: astra });
  await evaluateWinner();
  expect(row.lesson).toMatchObject({ reviewedBy: 'codex_astra', model: astra.model, latencyMs: expect.any(Number), takeaway,
    calibration: { metric: 'questionRate', predictedA: 1, predictedB: 0, measuredA: 1, measuredB: 0 } });
  expect(agent.engines()).toMatchObject({ mode: 'required', fallbacks: 0, failures: 0,
    stages: { tagging: { openai_decisions: 5 }, planning: { codex_astra: 1 }, seller_rules: { codex_astra: 1 }, lesson: { codex_astra: 1 } } });
  expect(json.mock.calls.filter(([, , o]) => o?.route === 'decisions')).toHaveLength(5);
});

it('journals a safe classification failure once, omits fake tags and identifies unassigned simulator traffic', async () => {
  vi.stubEnv('SHLOOP_MODEL_MODE', 'required');
  json.mockRejectedValue(Object.assign(new Error('sensitive provider text'), { errorClass: 'rate_limit' }));
  const simulator = { ...buyers[0], id: 'event_999', customerId: 'sim_1_9', enquiryId: 'sim_1_9' };
  await agent.ingest([...buyers, simulator]);
  await agent.ingest(buyers);
  expect(json).toHaveBeenCalledTimes(5);
  const questions = agent.questions('buyers', 20)!;
  expect(questions).toHaveLength(5);
  for (const q of questions) expect(q).toMatchObject({ tags: [],
    failure: { status: 'model_failed', stage: 'tagging', errorClass: 'rate_limit', model: 'gpt-6-luna' } });
  expect(JSON.stringify(questions)).not.toContain('sensitive');
  expect(agent.questions('tests', 20)).toMatchObject([{ message: { id: simulator.id }, tags: [{ by: 'test_traffic' }] }]);
  expect(agent.history()).toEqual([]);
  expect(agent.engines()).toMatchObject({ fallbacks: 0, failures: 5, stages: { tagging: { model_failed: 5, test_traffic: 1 } } });
});

it.each(['planning', 'seller_rules'] as const)('parks and restores a failed required %s stage without starting a test', async stage => {
  vi.stubEnv('SHLOOP_MODEL_MODE', 'required');
  vi.stubEnv('SHLOOP_ASTRA_MODEL', 'fixture-astra');
  json.mockImplementation(async (system, input, options) => {
    const schema = options?.schema?.properties ?? {};
    if (stage === 'planning' && 'index' in schema) return {
      index: 0, rootCause: 'Reported gap.', hypothesis: 'Visible guidance should help.',
      facts: [{ key: 'invented', messageIds: [buyers[0].id] }],
    };
    if (stage === 'seller_rules' && 'assessments' in schema) return { assessments: [] };
    return respond(system, input, options);
  });
  await agent.ingest(buyers);
  await agent.ingest([]);
  expect(agent.history()).toEqual([]);
  const failure = { status: 'model_failed', failure: { stage, errorClass: 'invalid_response', model: 'fixture-astra' } };
  expect(agent.issues()).toMatchObject([failure]);
  const saved = new AgentMemory(app.get(StoreApi).snapshot().store.id, 5, dir);
  expect([...saved.blocked.values()]).toMatchObject([failure]);
  expect(agent.engines()).toMatchObject({ failures: 1, fallbacks: 0 });
});

it.each(['timeout', 'provider_error', 'rate_limit', 'unavailable'])('recovers a %s plan after its cooldown', async errorClass => {
  vi.stubEnv('SHLOOP_MODEL_MODE', 'required');
  let now = Date.now();
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  let plans = 0;
  json.mockImplementation(async (system, input, options) => {
    if ('index' in (options?.schema?.properties ?? {}) && ++plans === 1) {
      throw Object.assign(new Error('Planning failed'), { errorClass });
    }
    return respond(system, input, options);
  });
  await agent.ingest(buyers);
  expect(agent.issues()).toMatchObject([{ status: 'model_failed', retries: 0, nextRetryAt: new Date(now + 60_000).toISOString() }]);
  expect(agent.engines()).toMatchObject({ failures: 1, modelFailedIssues: 1 });
  now += 59_999;
  await agent.ingest([]);
  expect(plans).toBe(1);
  now++;
  await agent.ingest([]);
  expect(plans).toBe(2);
  expect(agent.history()).toMatchObject([{ planner: 'codex_astra', verdict: { status: 'pass' } }]);
  expect(agent.engines()).toMatchObject({ failures: 1, modelFailedIssues: 0 });
});

it.each([['invalid_response', 4], ['provider_error', 4], ['authentication', 1], ['quota_exceeded', 1]] as const)(
  'caps planning calls after persistent %s across restart', async (errorClass, total) => {
    vi.stubEnv('SHLOOP_MODEL_MODE', 'required');
    let now = Date.now();
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    let plans = 0;
    json.mockImplementation(async (system, input, options) => {
      if ('index' in (options?.schema?.properties ?? {})) {
        plans++;
        throw Object.assign(new Error('Plan failed'), { errorClass });
      }
      return respond(system, input, options);
    });
    await agent.ingest(buyers);
    now += 60_000;
    await agent.ingest([]);
    await app.close();
    app = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(LlmService)
      .useValue({ enabled: true, agentRoutes: true, json }).compile();
    await app.init();
    agent = app.get(AgentService);
    for (let i = 0; i < 5; i++) {
      now += 60_000;
      await agent.ingest([]);
    }
    expect(plans).toBe(total);
    expect(agent.history()).toEqual([]);
    expect(agent.issues()).toMatchObject([{ status: 'model_failed', retries: total - 1, failure: { errorClass } }]);
    expect(agent.issues()[0].nextRetryAt).toBeUndefined();
    expect(agent.engines()).toMatchObject({ modelFailedIssues: 1 });
  });

it('plans only the globally largest buyer groups, keeps ties stable and later admits waiting issues', async () => {
  vi.stubEnv('SHLOOP_MODEL_MODE', 'required');
  vi.stubEnv('SHLOOP_PLAN_TOP', '2');
  vi.stubEnv('SHLOOP_MEASURE_GATE', 'off');
  const groups = [
    ['thermal_top', 'warmth', 5], ['neck_warmer', 'material', 6], ['knit_beanie', 'size', 6], ['fleece_jacket', 'care', 7],
  ] as const;
  const make = (productId: string, key: string, i: number, customer: number) => ({ ...buyers[0], productId,
    text: 'Can you explain the ' + key + '?', id: productId + '_' + i, enquiryId: productId + '_q_' + i, customerId: productId + '_b_' + customer });
  const messages = groups.flatMap(([id, key, n]) => Array.from({ length: n + (id === 'thermal_top' ? 10 : 0) }, (_, i) => make(id, key, i, i % n)));
  const plans: string[] = [];
  let checks = 0;
  json.mockImplementation(async (system, input, options) => {
    const data = JSON.parse(input);
    if (options?.route === 'decisions') return { topic: 'product_description_misleading', productId: data.latest.productId, confidence: 1 };
    const schema = options?.schema?.properties ?? {};
    if ('index' in schema) {
      plans.push(data.page.id);
      const [, key] = groups.find(([id]) => id === data.page.id)!;
      return { index: 0, rootCause: 'Buyers asked for this detail.', hypothesis: 'Visible guidance reduces questions.',
        facts: [{ key, messageIds: data.evidence.map((e: { messageId: string }) => e.messageId) }] };
    }
    if ('assessments' in schema) checks++;
    return respond(system, input, options);
  });
  await agent.ingest(messages);
  await agent.ingest([]);
  expect(plans).toEqual(['fleece_jacket', 'knit_beanie']);
  expect(checks).toBe(2);
  for (const row of agent.history()) {
    expect(row.measurement).toMatchObject({ sessions: 0, measurable: false });
    expect(row.experimentId).toEqual(expect.any(String));
    expect(row.proposal.hypothesis).not.toContain('Waiting for completed baseline');
  }
  await agent.ingest([make('neck_warmer', 'material', 6, 6), make('neck_warmer', 'material', 7, 7)]);
  expect(plans).toEqual(['fleece_jacket', 'knit_beanie', 'neck_warmer']);
  vi.stubEnv('SHLOOP_PLAN_TOP', '0');
  await agent.ingest([]);
  expect(plans).toEqual(['fleece_jacket', 'knit_beanie', 'neck_warmer', 'thermal_top']);
  expect(checks).toBe(4);
});

it('keeps baseline instructions out of a saved hypothesis when neither rate exists', async () => {
  vi.stubEnv('SHLOOP_MODEL_MODE', 'required');
  vi.stubEnv('SHLOOP_MEASURE_GATE', 'on');
  sellerVeto = true;
  const productId = 'neck_warmer';
  json.mockImplementation(async (system, input, options) => {
    if (options?.route === 'decisions') return { topic: 'product_description_misleading', productId, confidence: 1 };
    if ('index' in (options?.schema?.properties ?? {})) return { index: 0, rootCause: 'Missing fabric details.',
      hypothesis: 'Showing fabric lowers the question rate.', facts: [{ key: 'material', messageIds: buyers.map(b => b.id) }] };
    return respond(system, input, options);
  });
  await agent.ingest(buyers.map(b => ({ ...b, productId, text: 'What material is this?' })));
  expect(agent.history()).toMatchObject([{ verdict: { status: 'fail' },
    measurement: { sessions: 0, baselineRate: null, predictedRate: null },
    proposal: { hypothesis: 'Showing fabric lowers the question rate.' } }]);
});

it('reopens a baseline-parked issue with the gate off and preserves seller validation', async () => {
  vi.stubEnv('SHLOOP_MODEL_MODE', 'required');
  vi.stubEnv('SHLOOP_MEASURE_GATE', 'on');
  const productId = 'neck_warmer';
  json.mockImplementation(async (system, input, options) => {
    if (options?.route === 'decisions') return { topic: 'product_description_misleading', productId, confidence: 1 };
    if ('index' in (options?.schema?.properties ?? {})) return { index: 0, rootCause: 'Missing fabric details.',
      hypothesis: 'Showing fabric lowers the question rate.', facts: [{ key: 'material', messageIds: buyers.map(b => b.id) }] };
    return respond(system, input, options);
  });
  await agent.ingest(buyers.map(b => ({ ...b, productId, text: 'What material is this?' })));
  expect(agent.issues()).toMatchObject([{ status: 'not_measurable', measurement: { sessions: 0 } }]);
  expect(agent.history()).toEqual([]);
  vi.stubEnv('SHLOOP_MEASURE_GATE', 'off');
  sellerVeto = true;
  await agent.ingest([]);
  expect(agent.issues()).toEqual([]);
  expect(agent.history()).toMatchObject([{ verdict: { status: 'fail' }, rulesCheckedBy: 'codex_astra',
    measurement: { sessions: 0, measurable: false } }]);
  expect(agent.history()[0].experimentId).toBeUndefined();
});

it('preserves the shared decision when the required lesson fails, without a metrics takeaway', async () => {
  vi.stubEnv('SHLOOP_MODEL_MODE', 'required');
  json.mockImplementation(async (system, input, options) =>
    'takeaway' in (options?.schema?.properties ?? {}) ? { takeaway: '' } : respond(system, input, options));
  await agent.ingest(buyers);
  await evaluateWinner();
  const lesson = agent.history()[0].lesson!;
  expect(lesson).toMatchObject({ decision: { outcome: 'promote' }, reviewedBy: 'model_failed', errorClass: 'invalid_response' });
  expect(lesson.takeaway).toBeUndefined();
  expect(agent.engines()).toMatchObject({ failures: 1, fallbacks: 0 });
});

it('lets Astra map warmth language to the jacket layer fact and tests the exact catalog sentence', async () => {
  vi.stubEnv('SHLOOP_MODEL_MODE', 'required');
  const product = app.get(StoreApi).snapshot().products.find(p => p.id === 'fleece_jacket')!;
  expect(product.facts.layer).toBeTruthy();
  const baseline: ShopEventInput[] = Array.from({ length: 10 }, (_, i) => {
    const visit = { sessionId: 'jacket_' + i, productId: product.id, experimentId: null, arm: null, value: 0 };
    return [{ ...visit, type: 'ask' as const }, { ...visit, type: 'leave' as const }];
  }).flat();
  app.get(ShopEventStore).append(baseline);
  json.mockImplementation(async (system, input, options) => {
    if (options?.route === 'decisions') return { topic: 'product_description_misleading', productId: product.id, confidence: 1 };
    if ('index' in (options?.schema?.properties ?? {})) return { index: 0, rootCause: 'The role of the jacket in cold weather is unclear.',
      hypothesis: 'Layer guidance reduces questions.', facts: [{ key: 'layer', messageIds: buyers.map(b => b.id) }] };
    return respond(system, input, options);
  });
  await agent.ingest(buyers.map(b => ({ ...b, productId: product.id, text: 'Will I stay comfortable in low temperatures?' })));
  expect(agent.history()).toHaveLength(1);
  const [row] = agent.history();
  expect(row.proposal.patches).toMatchObject([{ type: 'update_content', payload: { field: 'description',
    value: expect.stringContaining(product.facts.layer) } }]);
  expect(row.proposal.patches[0]).toMatchObject({ payload: { value: expect.stringMatching(/[.!?]$/) } });
  expect(row).toMatchObject({ planner: 'codex_astra', verdict: { status: 'pass' }, measurement: { covered: 5, questions: 5 } });
});

it('limits tag calls to eight, builds chronological context and commits in timestamp order', async () => {
  vi.stubEnv('SHLOOP_MODEL_MODE', 'required');
  let active = 0;
  let peak = 0;
  const contexts = new Map<string, string[]>();
  json.mockImplementation(async (_system, input) => {
    active++;
    peak = Math.max(peak, active);
    const parsed = JSON.parse(input);
    contexts.set(parsed.latest.text, parsed.earlier.map((r: { text: string }) => r.text));
    await new Promise<void>(resolve => setImmediate(resolve));
    active--;
    return { topic: 'none', productId: 'thermal_top', confidence: 1 };
  });
  const messages = Array.from({ length: 12 }, (_, i) => ({ ...buyers[0], id: 'm' + i, text: 'turn ' + i,
    at: new Date(Date.UTC(2026, 11, 5, 0, i)).toISOString() }));
  await agent.ingest([...messages].reverse());
  expect(peak).toBe(8);
  expect(contexts.get('turn 3')).toEqual(['turn 0', 'turn 1', 'turn 2']);
  expect(contexts.get('turn 11')).toEqual(['turn 5', 'turn 6', 'turn 7', 'turn 8', 'turn 9', 'turn 10']);
  expect(agent.questions('buyers', 20)?.map(q => q.message.id)).toEqual(messages.map(m => m.id));
});

it('accepts unrelated buyer intake while the first issue waits for Astra', async () => {
  vi.stubEnv('SHLOOP_MODEL_MODE', 'required');
  let started!: () => void;
  let finish!: () => void;
  const planning = new Promise<void>(r => { started = r; });
  const gate = new Promise<void>(r => { finish = r; });
  json.mockImplementation(async (system, input, options) => {
    if ('index' in (options?.schema?.properties ?? {})) { started(); await gate; }
    if (options?.route === 'decisions' && JSON.parse(input).latest.text === 'Thank you.') {
      return { topic: 'none', productId: null, confidence: 1 };
    }
    return respond(system, input, options);
  });
  const first = agent.ingest(buyers);
  await planning;
  try {
    await agent.ingest([{ ...buyers[0], id: 'unrelated', productId: null, text: 'Thank you.' }]);
    expect(agent.tags()).toHaveLength(6);
    expect(agent.history()).toHaveLength(0);
  } finally { finish(); await first; }
  expect(agent.history()).toHaveLength(1);
});

it('keeps an interrupted required review pending on an offline restart', async () => {
  vi.stubEnv('SHLOOP_MODEL_MODE', 'required');
  await agent.ingest(buyers);
  await evaluateWinner();
  const file = join(dir, 'agent', encodeURIComponent(app.get(StoreApi).snapshot().store.id) + '.jsonl');
  await app.close();
  const entries = readFileSync(file, 'utf8').trimEnd().split('\n');
  expect(JSON.parse(entries.at(-1)!).type).toBe('review');
  writeFileSync(file, entries.slice(0, -1).join('\n') + '\n');
  vi.stubEnv('SHLOOP_MODEL_MODE', 'off');
  json.mockClear();
  app = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(LlmService)
    .useValue({ enabled: true, agentRoutes: true, json }).compile();
  await app.init();
  agent = app.get(AgentService);
  await agent.ingest([]);
  expect(json).not.toHaveBeenCalled();
  expect(agent.history()[0].lesson).toMatchObject({ reviewPending: true, requiredReview: true });
  expect(agent.history()[0].lesson?.takeaway).toBeUndefined();
});
