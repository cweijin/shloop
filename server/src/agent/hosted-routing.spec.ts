import 'reflect-metadata';
import { Test, type TestingModule } from '@nestjs/testing';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AppModule } from '../app.module.js';
import { LlmService } from '../common/llm.service.js';
import { AnalyticsApi, ShopEventStore, StoreApi, TOPICS, type Arm, type ShopEventInput } from '../contracts/index.js';
import { AgentService } from './agent.service.js';

interface RoutedRequest { route: 'decisions' | 'codex'; schema?: { properties: Record<string, unknown> } }
const takeaway = 'The measured variant had fewer questions. Keep the catalog warmth guidance visible.';
let sellerVeto = false;
async function respond(_system: string, input: string, options?: RoutedRequest): Promise<Record<string, unknown>> {
  if (options?.route === 'decisions') return { topic: 'product_description_misleading', productId: 'thermal_top', confidence: 0.97 };
  if (options?.route !== 'codex') throw new Error('Unexpected model route');
  const properties = options.schema?.properties ?? {};
  if ('index' in properties) return { index: 0, rootCause: 'Buyers need warmth details.', hypothesis: 'Visible guidance should reduce questions.' };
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
  expect(TOPICS).toHaveLength(6);
  for (const topic of TOPICS) expect(tag[0]).toContain(topic);
  expect(JSON.parse(tag[1]).latest.text).toBe(buyers[0].text);
  expect(plan[2]).toEqual({ route: 'codex', schema: strictObject({
    index: { type: 'integer' }, rootCause: { type: 'string' }, hypothesis: { type: 'string' },
  }) });
  expect(seller[2]).toEqual({ route: 'codex', schema: strictObject({
    assessments: { type: 'array', items: strictObject({ instruction: { type: 'string' }, allowed: { type: 'boolean' } }) },
  }) });
  expect(JSON.parse(seller[1]).instructions).toEqual([
    'Use the listed prices.', 'The only Thermal Duo colour swap is the second top from charcoal to navy with zero surcharge.',
    'Describe layering without a temperature guarantee.',
  ]);
  expect(review[2]).toEqual({ route: 'codex', schema: strictObject({ takeaway: { type: 'string' } }) });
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
