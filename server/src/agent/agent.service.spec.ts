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
import { EVENTS, StoreApi, type Arm, type EventPayloads, type Experiment, type Proposal, type Verdict } from '../contracts/index.js';
import { AgentService } from './agent.service.js';

let app: INestApplication;
let dir: string;
let agent: AgentService;
let bus: EventEmitter2;
const api = () => request(app.getHttpServer());
const messages = () => app.get(PackService).load().messages;
const ingested = () => messages().filter(m => m.productId === 'thermal_top');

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

it('saves each shared evaluation and starts a distinct attempt only after the final decision', async () => {
  await api().post('/api/agent/messages').send(ingested()).expect(201);
  const [first]: Experiment[] = (await api().get('/api/experiments')).body;
  const decided: EventPayloads[typeof EVENTS.experimentDecided][] = [];
  bus.on(EVENTS.experimentDecided, event => decided.push(event));
  async function finishLook(look: number) {
    const buyers = Array.from({ length: 20 }, (_, i) => ({
      buyerId: 'visit_' + look + '_' + i, productId: 'thermal_top', pairId: 'pair_' + look + '_' + Math.floor(i / 2),
    }));
    const { body } = await api().post('/api/experiments/assign').send({ buyers }).expect(201);
    const events = body.assignments.map((a: { buyerId: string; experimentId: string; arm: Arm }, i: number) => ({
      sessionId: a.buyerId, experimentId: a.experimentId, arm: a.arm, productId: 'thermal_top',
      pairId: buyers[i].pairId, type: 'leave', value: 0,
    }));
    const tracking = await api().post('/api/tracking/events').send(events).expect(200);
    expect(tracking.body.rejected).toEqual([]);
  }
  await finishLook(1);
  expect(decided).toHaveLength(0);
  expect(agent.history()).toHaveLength(1);
  expect(agent.history()[0].evaluations).toMatchObject([{ look: 1, final: false, decision: { outcome: 'hold' } }]);
  expect(agent.history()[0].lesson).toBeUndefined();
  expect((await api().get('/api/experiments/' + first.id)).body.status).toBe('running');
  await finishLook(2);
  await vi.waitFor(() => expect(agent.history()).toHaveLength(2));
  expect(decided).toHaveLength(1);
  expect(agent.history()[0].evaluations?.map(e => [e.look, e.final])).toEqual([[1, false], [2, true]]);
  expect(agent.history()[0].lesson?.decision).toEqual(decided[0].decision);
  expect(agent.history()[1].proposal.patches[0].type).toBe('add_faq');
  bus.emit(EVENTS.experimentDecided, decided[0]);
  await agent.ingest([]);
  expect(agent.history()).toHaveLength(2);
});
