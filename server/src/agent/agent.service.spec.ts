import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Test } from '@nestjs/testing';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AppModule } from '../app.module.js';
import { LlmService } from '../common/llm.service.js';
import { PackService } from '../common/pack.service.js';
import { EVENTS, StoreApi, type Arm, type EventPayloads, type Experiment, type Proposal, type ShopEventInput, type Verdict } from '../contracts/index.js';
import { AgentService } from './agent.service.js';

let app: INestApplication;
let dir: string;
let agent: AgentService;
let bus: EventEmitter2;
const api = () => request(app.getHttpServer());
const messages = () => app.get(PackService).load().messages;
const ingested = () => messages().filter(m => m.productId === 'thermal_top');

async function seedBaseline(products: string[], asks = 16, sessions = 20, batch = 'baseline') {
  const events: ShopEventInput[] = [];
  for (const productId of products) {
    for (let i = 0; i < sessions; i++) {
      const visit = { sessionId: batch + '_' + productId + '_' + i, productId, experimentId: null, arm: null, value: 0 };
      events.push({ ...visit, type: 'view' });
      if (i < asks) events.push({ ...visit, type: 'ask',
        ...(productId === 'head_to_toe' && { reason: 'unclear:bundle_contents' }) });
      events.push(i === 0 ? { ...visit, type: 'buy', value: 39 } : { ...visit, type: 'leave' });
    }
  }
  const result = await api().post('/api/tracking/events').send(events).expect(200);
  expect(result.body.rejected).toEqual([]);
  expect(result.body.accepted).toHaveLength(events.length);
}

function questions(prefix: string, text: string, productId = 'thermal_top') {
  return Array.from({ length: 5 }, (_, i) => ({ ...messages()[0], id: prefix + '_' + i,
    customerId: prefix + '_buyer_' + i, enquiryId: prefix + '_enquiry_' + i, productId, text }));
}

async function finishLook(experiment: Experiment, look: number, asks: 'none' | 'both' | 'control' = 'none') {
  const buyers = Array.from({ length: 2 * experiment.target }, (_, i) => ({
    buyerId: experiment.id + '_' + look + '_' + i, productId: 'thermal_top',
    pairId: experiment.id + '_pair_' + look + '_' + Math.floor(i / 2),
  }));
  const { body } = await api().post('/api/experiments/assign').send({ buyers }).expect(201);
  const events: ShopEventInput[] = [];
  for (const [i, assignment] of (body.assignments as { buyerId: string; experimentId: string; arm: Arm }[]).entries()) {
    expect(assignment.experimentId).toBe(experiment.id);
    const visit = { sessionId: assignment.buyerId, experimentId: assignment.experimentId, arm: assignment.arm,
      pairId: buyers[i].pairId, productId: buyers[i].productId, value: 0 };
    if (asks === 'both') events.push({ ...visit, type: 'ask', text: 'Can I collect this top in Puchong?' });
    if (asks === 'control' && assignment.arm === 'A') events.push({ ...visit, type: 'ask' });
    events.push({ ...visit, type: 'leave' });
  }
  const tracking = await api().post('/api/tracking/events').send(events).expect(200);
  expect(tracking.body.rejected).toEqual([]);
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'shloop-agent-'));
  vi.stubEnv('SHLOOP_STATE_DIR', dir);
  vi.stubEnv('SHLOOP_PACK', 'winter_demo');
  vi.stubEnv('SHLOOP_THRESHOLD', '5');
  vi.stubEnv('SHLOOP_BUYERS_PER_ARM', '10');
  const module = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(LlmService).useValue({ enabled: false }).compile();
  app = module.createNestApplication();
  app.setGlobalPrefix('api');
  await app.init();
  agent = app.get(AgentService);
  bus = app.get(EventEmitter2);
});
afterEach(async () => {
  await app.close();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

it('routes each valid winter change once and retains quantities and prices for the new set', async () => {
  vi.stubEnv('SHLOOP_BUYERS_PER_ARM', '100');
  await seedBaseline(['thermal_top', 'thermal_duo', 'thermal_long_johns', 'crew_socks', 'head_to_toe']);
  const validated: Proposal[] = [];
  bus.on(EVENTS.proposalValidated, ({ proposal }: EventPayloads[typeof EVENTS.proposalValidated]) => validated.push(proposal));
  await api().post('/api/agent/messages').send(messages()).expect(201);
  await api().post('/api/agent/messages').send(messages()).expect(201);
  const proposals = agent.proposals();
  expect(proposals.map(row => row.verdict.status)).toEqual(Array(4).fill('pass'));
  expect(validated.map(p => p.id).sort()).toEqual(proposals.map(p => p.proposal.id).sort());
  const issue = (topic: string) => validated.find(p => p.trigger.topic === topic)!;
  expect(issue('product_name_misleading').patches[0]).toMatchObject({ productId: 'head_to_toe', type: 'update_content', payload: { field: 'name' } });
  expect(issue('bundle_swap').patches[0]).toMatchObject({ productId: 'thermal_duo', type: 'add_option_group' });
  const patch = issue('bundle_offer').patches[0];
  expect(patch.type).toBe('add_bundle');
  if (patch.type !== 'add_bundle') throw new Error('Missing new bundle');
  expect(patch.payload.price).toBe(66.40);
  expect(patch.payload.items).toHaveLength(2);
  expect(patch.payload.items).toEqual(expect.arrayContaining([
    { productId: 'thermal_long_johns', quantity: 1 }, { productId: 'crew_socks', quantity: 2 },
  ]));
  const { body: exps } = await api().get('/api/experiments').expect(200);
  expect(exps).toHaveLength(4);
});

it('rejects a banned claim at ingest and leaves the experiment queue empty', async () => {
  await seedBaseline(['thermal_top']);
  const store = app.get(StoreApi);
  vi.spyOn(store, 'rules').mockReturnValue({ ...store.rules(), bannedClaims: ['base layer'] });
  const accepted = vi.fn();
  const rejected: Verdict[] = [];
  bus.on(EVENTS.proposalValidated, accepted);
  bus.on(EVENTS.proposalRejected, ({ verdict }: EventPayloads[typeof EVENTS.proposalRejected]) => rejected.push(verdict));
  await api().post('/api/agent/messages').send(ingested()).expect(201);
  expect(accepted).not.toHaveBeenCalled();
  expect(rejected).toHaveLength(1);
  expect(rejected[0]).toMatchObject({ status: 'fail', violations: expect.arrayContaining([expect.stringContaining('Banned claim')]) });
  expect((await api().get('/api/experiments')).body).toEqual([]);
  await api().post('/api/agent/proposals/' + rejected[0].proposalId + '/approve').expect(404);
});

it('retries a single-facet issue only after its final hold and records exhaustion without an empty proposal', async () => {
  await seedBaseline(['thermal_top']);
  const demand = questions('warmth', 'How warm is the Thermal Crew Top?');
  await api().post('/api/agent/messages').send(demand).expect(201);
  const [first]: Experiment[] = (await api().get('/api/experiments')).body;
  expect(first.proposal.patches[0]).toMatchObject({ type: 'update_content', payload: { field: 'description' } });
  const decided: EventPayloads[typeof EVENTS.experimentDecided][] = [];
  bus.on(EVENTS.experimentDecided, event => decided.push(event));
  await finishLook(first, 1, 'both');
  expect(decided).toHaveLength(0);
  expect(agent.history()).toHaveLength(1);
  expect(agent.history()[0].evaluations).toMatchObject([{ look: 1, final: false, decision: { outcome: 'hold' } }]);
  expect(agent.history()[0].lesson).toBeUndefined();
  expect((await api().get('/api/experiments/' + first.id)).body.status).toBe('running');
  await finishLook(first, 2);
  await vi.waitFor(() => expect(agent.history()).toHaveLength(2));
  expect(decided).toHaveLength(1);
  expect(agent.history()[0].evaluations?.map(e => [e.look, e.final])).toEqual([[1, false], [2, true]]);
  expect(agent.history()[0].lesson?.decision).toEqual(decided[0].decision);
  expect(agent.history()[1].proposal.patches[0].type).toBe('add_faq');
  expect(agent.history()[1].proposal.trigger.messageIds).toEqual(demand.map(m => m.id));
  expect(agent.history()[0].residuals?.[first.id]).toMatchObject({ A: { count: 10 }, B: { count: 10 } });
  bus.emit(EVENTS.experimentDecided, decided[0]);
  await agent.ingest([]);
  expect(agent.history()).toHaveLength(2);
  const second = (await api().get('/api/experiments')).body[1] as Experiment;
  await finishLook(second, 1);
  await finishLook(second, 2);
  await vi.waitFor(() => expect(agent.issues()[0]?.status).toBe('exhausted'));
  expect(agent.proposals().map(p => p.proposal.patches.length)).toEqual([1, 1]);
  expect((await api().get('/api/experiments')).body).toHaveLength(2);
});

it('enrolls a bundle rename using tagged baseline visits whose wording misses the contents matcher', async () => {
  const productId = 'head_to_toe';
  const events: ShopEventInput[] = [];
  for (let i = 0; i < 5; i++) {
    const visit = { productId, sessionId: 'packing_' + i, experimentId: null, arm: null, value: 0 };
    events.push({ ...visit, type: 'view' },
      { ...visit, type: 'ask', text: 'Can I cross a jacket off my packing list?' },
      { ...visit, type: 'leave' });
  }
  await api().post('/api/tracking/events').send(events).expect(200);
  await agent.ingest([]);
  await vi.waitFor(() => {
    expect(agent.history()).toEqual([expect.objectContaining({
      proposal: expect.objectContaining({ patches: [expect.objectContaining({
        productId, type: 'update_content', payload: expect.objectContaining({ field: 'name' }),
      })] }),
      measurement: expect.objectContaining({ contentsAskers: 5, sessions: 5, measurable: true }),
      experimentId: expect.any(String),
    })]);
  });
});

it('reports missing and low measured baselines for the name issue without starting a trial', async () => {
  const batch = messages().filter(m => m.productId === 'head_to_toe');
  await api().post('/api/agent/messages').send(batch).expect(201);
  const issues = () => api().get('/api/agent/issues').expect(200);
  expect((await issues()).body).toMatchObject([{ status: 'not_measurable', trigger: { topic: 'product_name_misleading' },
    measurement: { sessions: 0, baselineRate: null, measurable: false } }]);
  await seedBaseline(['head_to_toe'], 1);
  await vi.waitFor(async () => {
    const [row] = (await issues()).body;
    expect(row).toMatchObject({ status: 'not_measurable', measurement: { sessions: 20, askers: 1, baselineRate: 0.05, measurable: false } });
    expect(row.measurement.covered).toBeGreaterThan(0);
    expect(row.measurement.z).toBeLessThan(2.24);
  });
  expect(agent.proposals()).toHaveLength(0);
  expect((await api().get('/api/experiments')).body).toHaveLength(0);
  await seedBaseline(['head_to_toe'], 20, 20, 'more_demand');
  await vi.waitFor(() => expect(agent.proposals()).toHaveLength(1));
  expect(agent.proposals()[0].proposal.patches[0]).toMatchObject({ type: 'update_content', payload: { field: 'name' } });
});

it('uses identifiable unassigned simulator visits for measurement while only real enquiries open the issue', async () => {
  const events: ShopEventInput[] = [];
  for (let i = 0; i < 8; i++) {
    const visit = { sessionId: 'sim_31_' + i, productId: 'thermal_top', experimentId: null, arm: null, value: 0 };
    events.push({ ...visit, type: 'view' }, { ...visit, type: 'ask', text: 'How warm is this top?' }, { ...visit, type: 'leave' });
  }
  const tracking = await api().post('/api/tracking/events').send(events).expect(200);
  expect(tracking.body.rejected).toEqual([]);
  await agent.ingest([]);
  expect(agent.tags()).toHaveLength(8);
  expect(agent.topics()).toHaveLength(0);
  expect(agent.proposals()).toHaveLength(0);
  const real = questions('real', 'How warm is this top?');
  await api().post('/api/agent/messages').send(real).expect(201);
  const [attempt] = agent.history();
  expect(attempt.proposal.trigger).toMatchObject({ customers: 5, messageIds: real.map(m => m.id) });
  expect(attempt.measurement).toMatchObject({ sessions: 8, askers: 8, baselineRate: 1, measurable: true });
});

it('defers two edits of the same field and rebuilds the second against the published description', async () => {
  await seedBaseline(['thermal_top']);
  await api().post('/api/agent/messages').send(questions('warmth', 'How warm is the Thermal Crew Top?')).expect(201);
  await api().post('/api/agent/messages').send(questions('pickup', 'Can I collect my order in Puchong?')).expect(201);
  const before: Experiment[] = (await api().get('/api/experiments')).body;
  expect(before).toHaveLength(1);
  expect(agent.proposals()).toHaveLength(1);
  expect(agent.issues()).toHaveLength(0);
  expect(agent.topics()).toEqual(expect.arrayContaining([expect.objectContaining({ topic: 'policy_misleading', customers: 5 })]));
  const first = before[0];
  expect(first.proposal.trigger.topic).toBe('product_description_misleading');
  await finishLook(first, 1, 'control');
  expect((await api().get('/api/experiments/' + first.id)).body.decision?.outcome).toBe('promote');
  await vi.waitFor(() => expect(agent.history()).toHaveLength(2));
  const [published, replanned] = agent.history();
  expect(published.lesson?.decision.outcome).toBe('promote');
  expect(replanned.proposal.trigger.topic).toBe('policy_misleading');
  expect(replanned.baseVersion).toBe(published.lesson?.publishedVersionId);
  const patch = replanned.proposal.patches[0];
  expect(patch).toMatchObject({ type: 'update_content', productId: 'thermal_top', payload: { field: 'description' } });
  if (patch.type !== 'update_content') throw new Error('Missing deferred description change');
  const live = app.get(StoreApi).snapshot().products.find(p => p.id === 'thermal_top')!;
  const pickup = app.get(PackService).load().policies.find(p => p.id === 'pickup')!;
  expect(patch.payload.value).toBe(live.description + ' ' + pickup.text);
  expect((await api().get('/api/experiments')).body[1]).toMatchObject({ controlVersionId: replanned.baseVersion, status: 'running' });
});
