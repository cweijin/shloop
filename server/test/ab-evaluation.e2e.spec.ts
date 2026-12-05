import 'reflect-metadata';
import { Logger, Module, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { AgentModule } from '../src/agent/agent.module.js';
import { EventBusService } from '../src/common/event-bus.service.js';
import { LlmService } from '../src/common/llm.service.js';
import { PackService } from '../src/common/pack.service.js';
import { fixtures } from '../src/contracts/fixture-data.js';
import { AnalyticsApi, EVENTS, StoreApi, type Arm, type Experiment, type LoggedEvent,
  type Patch, type ShopEventInput } from '../src/contracts/index.js';

let app: INestApplication;
let dir: string;
@Module({}) class ValidatedProposalTestModule {}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'shloop-evaluation-'));
  vi.stubEnv('SHLOOP_STATE_DIR', dir);
  vi.stubEnv('SHLOOP_BUYERS_PER_ARM', '4');
  const module = await Test.createTestingModule({ imports: [AppModule] })
    .overrideModule(AgentModule).useModule(ValidatedProposalTestModule)
    .overrideProvider(PackService).useValue({ load: () => ({
      ...structuredClone(fixtures.view), rules: fixtures.rules, messages: fixtures.messages,
    }) })
    .overrideProvider(LlmService).useValue({ enabled: false }).compile();
  app = module.createNestApplication();
  app.setGlobalPrefix('api');
  await app.init();
});
afterEach(async () => {
  await app?.close();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

const api = () => request(app.getHttpServer());
async function start(id = 'proposal', patches = fixtures.proposal.proposal.patches): Promise<Experiment> {
  const { proposal, verdict } = structuredClone(fixtures.proposal);
  app.get(EventBusService).emit(EVENTS.proposalValidated, { proposal: { ...proposal, id, patches },
    verdict: { ...verdict, proposalId: id } });
  const { body } = await api().get('/api/experiments').expect(200);
  return body.find((e: Experiment) => e.proposal.id === id);
}
function event(id: string, arm: Arm, sessionId: string, type: ShopEventInput['type'], value = 0): ShopEventInput {
  return { experimentId: id, arm, sessionId, type, productId: 'thermal_top', value };
}
async function append(events: ShopEventInput[]) {
  const { body } = await api().post('/api/tracking/events').send(events).expect(200);
  expect(body.rejected).toEqual([]);
}
async function result(id: string): Promise<Experiment> {
  return (await api().get('/api/experiments/' + id).expect(200)).body;
}

function renameProduct(productId: string): Patch {
  return { type: 'update_content', id: 'rename_' + productId, productId, payload: { field: 'name', value: 'New name' } };
}

const newBundle: Patch = { type: 'add_bundle', id: 'add_set', productId: null, payload: {
  id: 'new_set', name: 'Sock set', description: 'A pair of wool socks.',
  items: [{ productId: 'wool_socks', quantity: 1 }], price: fixtures.view.products.find(p => p.id === 'wool_socks')!.price,
} };

it.each([
  { first: renameProduct('bundle_starter'), next: renameProduct('wool_socks') },
  { first: renameProduct('wool_socks'), next: newBundle },
])('queues a test sharing a bundle component and starts it after the first test finishes ($first.id first)', async ({ first, next }) => {
  const running = await start('first', [first]);
  const waiting = await start('next', [next]);
  expect(running.status).toBe('running');
  expect(waiting.status).toBe('queued');
  await api().get('/api/experiments/' + waiting.id + '/store?arm=B').expect(409);

  const traffic = Array.from({ length: 2 * running.target }, (_, i) =>
    (['A', 'B'] as const).map(arm => event(running.id, arm, arm + i, 'leave'))).flat();
  await append(traffic);
  expect((await result(running.id)).status).toBe('held');
  expect((await result(waiting.id)).status).toBe('running');
});

it('refreshes unaffected arms after a public restore and publishes a later win against the restored version', async () => {
  const store = app.get(StoreApi);
  const base = store.snapshot();
  store.apply([newBundle], 'Create the test bundle');
  const trial = await start('leggings', [renameProduct('fleece_leggings')]);

  await api().post('/api/store/versions/' + base.versionId + '/rollback').expect(201);
  for (const arm of ['A', 'B']) {
    const { body } = await api().get('/api/experiments/' + trial.id + '/store?arm=' + arm).expect(200);
    expect(body.products.some((p: { id: string }) => p.id === 'new_set')).toBe(false);
  }
  expect((await result(trial.id)).controlVersionId).toBe(base.versionId);
  const traffic = Array.from({ length: trial.target }, (_, i) => [
    event(trial.id, 'A', 'a' + i, 'ask'), event(trial.id, 'A', 'a' + i, 'buy', 10),
    event(trial.id, 'B', 'b' + i, 'buy', 10),
  ]).flat().map(e => ({ ...e, productId: 'fleece_leggings' }));
  await append(traffic);
  expect((await result(trial.id)).status).toBe('promoted');
  expect(store.snapshot().products.find(p => p.id === 'fleece_leggings')?.name).toBe('New name');
});

it('holds a trial before evaluating incoming traffic if restore changes a tested page', async () => {
  const store = app.get(StoreApi);
  const base = store.snapshot();
  const initial = store.apply([renameProduct('wool_socks')], 'Edit a tested component');
  const trial = await start('bundle', [renameProduct('bundle_starter')]);
  const queued = await start('socks', [renameProduct('wool_socks')]);
  expect(queued.status).toBe('queued');
  await api().post('/api/experiments/assign').send({ sessionId: 'visitor', productId: 'wool_socks' }).expect(201);

  await api().post('/api/store/versions/' + base.versionId + '/rollback').expect(201);
  // The next action is the tracking batch itself, before any request for arms or assignments.
  const compare = vi.spyOn(app.get(AnalyticsApi), 'compare');
  const traffic = Array.from({ length: trial.target }, (_, i) => (['A', 'B'] as const)
    .map(arm => event(trial.id, arm, arm + i, 'leave'))).flat();
  await append(traffic);
  expect(compare).not.toHaveBeenCalled();
  expect(await result(trial.id)).toMatchObject({ status: 'held', controlVersionId: initial.id, evaluations: [],
    decision: { outcome: 'hold' }, finishedAt: expect.any(String) });
  expect((await result(queued.id)).status).toBe('running');
  const assigned = await api().post('/api/experiments/assign').send({ sessionId: 'visitor', productId: 'wool_socks' }).expect(201);
  expect(assigned.body.experimentId).toBe(queued.id);
  await append(traffic);
  const log: LoggedEvent[] = (await api().get('/api/events')).body;
  expect(log.filter(e => e.name === EVENTS.experimentDecided)).toHaveLength(1);
});

it('holds a trial whose target disappeared and continues refreshing the other trials', async () => {
  const store = app.get(StoreApi);
  const base = store.snapshot();
  store.apply([newBundle], 'Create the test bundle');
  const bundle = await start('bundle', [renameProduct('new_set')]);
  const other = await start('leggings', [renameProduct('fleece_leggings')]);

  await api().post('/api/store/versions/' + base.versionId + '/rollback').expect(201);
  const assigned = await api().post('/api/experiments/assign').send({ sessionId: 'visitor', productId: 'wool_socks' }).expect(201);
  expect(assigned.text).toBe('null');
  expect((await result(bundle.id)).status).toBe('held');
  expect(await result(other.id)).toMatchObject({ status: 'running', controlVersionId: base.versionId });
});

it('isolates a preview failure while reconciling unchanged pages', async () => {
  const store = app.get(StoreApi);
  const first = await start('top', [renameProduct('thermal_top')]);
  const second = await start('leggings', [renameProduct('fleece_leggings')]);
  const error = new Error('Preview unavailable');
  const log = vi.spyOn(Logger, 'error').mockImplementation(() => {});
  vi.spyOn(store, 'preview').mockImplementationOnce(() => { throw error; });

  const current = store.apply([renameProduct('wool_socks')], 'Edit another page');
  expect(log).toHaveBeenCalledWith(error, 'AbtestService');
  expect(await result(first.id)).toMatchObject({ status: 'held', controlVersionId: first.controlVersionId });
  expect(await result(second.id)).toMatchObject({ status: 'running', controlVersionId: current.id });
});

it('requires the landing product and assigns new visitor sessions only to an eligible test', async () => {
  const bundle = await start('bundle', [renameProduct('bundle_starter')]);
  const other = await start('leggings', [renameProduct('fleece_leggings')]);
  const assign = (sessionId: string, productId?: unknown) =>
    api().post('/api/experiments/assign').send({ sessionId, productId });

  for (const invalid of [undefined, null, ' ', 123]) await assign('visitor', invalid).expect(400);
  expect((await assign('visitor', 'unrelated').expect(201)).text).toBe('null');
  const eligible = (await assign('visitor', 'wool_socks').expect(201)).body;
  expect(eligible.experimentId).toBe(bundle.id);
  expect((await assign('visitor', 'fleece_leggings').expect(201)).body).toEqual(eligible);
  expect((await assign('another_visitor', 'fleece_leggings').expect(201)).body.experimentId).toBe(other.id);
});

it('evaluates the assigned arms through tracking, promotes once and then releases an overlapping test', async () => {
  const { id, target } = await start();
  const queued = await start('next');
  expect(queued.status).toBe('queued');
  const apply = vi.spyOn(app.get(StoreApi), 'apply');
  const buyers = Array.from({ length: target * 2 }, (_, i) => ({
    buyerId: 's' + i, pairId: 'pair_' + Math.floor(i / 2), productId: 'thermal_top',
  }));
  const assign = async () => (await api().post('/api/experiments/assign').send({ buyers })).body.assignments as
    { arm: Arm; buyerId: string; experimentId: string }[];
  const assignments = await assign();
  expect(await assign()).toEqual(assignments);
  const traffic: ShopEventInput[] = [];
  for (const arm of ['A', 'B'] as const) {
    const selected = assignments.filter(a => a.arm === arm).slice(0, target);
    expect(selected).toHaveLength(target);
    for (const { buyerId, experimentId } of selected) {
      expect(experimentId).toBe(id);
      if (arm === 'A') traffic.push(event(id, arm, buyerId, 'ask'));
      traffic.push(event(id, arm, buyerId, 'buy', 10));
    }
  }
  const last = traffic.pop()!;
  await append([...traffic, event(id, 'B', 'unfinished', 'ask')]);
  expect((await result(id)).evaluations).toEqual([]);
  await append([last]);
  const promoted = await result(id);
  expect(promoted).toMatchObject({ status: 'promoted', finished: { A: 4, B: 4 },
    evaluations: [{ look: 1, alpha: 0.025, final: true, comparison: { a: { askers: 4 }, b: { askers: 0 } } }] });
  expect((await result(queued.id)).status).toBe('running');
  await append([last]);
  expect(apply).toHaveBeenCalledExactlyOnceWith(promoted.proposal.patches, expect.stringContaining(id));
});

it('keeps the first hold open and closes at the second hold, even when one batch spans both looks', async () => {
  const { id } = await start();
  const apply = vi.spyOn(app.get(StoreApi), 'apply');
  const ends = Array.from({ length: 8 }, (_, i) => (['A', 'B'] as const).map(arm => event(id, arm, arm + i, 'leave'))).flat();
  await append([...ends, ...ends]);
  const held = await result(id);
  expect(held.status).toBe('held');
  expect(held.evaluations?.map(e => [e.look, e.comparison.a.sessions, e.final])).toEqual([[1, 4, false], [2, 8, true]]);
  expect(apply).not.toHaveBeenCalled();
  const log: LoggedEvent[] = (await api().get('/api/events')).body;
  expect(log.filter(e => e.name === EVENTS.experimentEvaluated || e.name === EVENTS.experimentDecided)
    .map(e => e.name)).toEqual([EVENTS.experimentEvaluated, EVENTS.experimentEvaluated, EVENTS.experimentDecided]);
});

it('retries the original look after an evaluation error, then waits for both arms before look two', async () => {
  const { id } = await start();
  const log = vi.spyOn(Logger, 'error').mockImplementation(() => {});
  const comparison = vi.spyOn(app.get(AnalyticsApi), 'compare').mockImplementationOnce(() => { throw new Error('temporary'); });
  const ends = (n: number, count: number, arm: Arm) => Array.from({ length: count }, (_, i) => event(id, arm, arm + (n+i), 'leave'));
  await append([...ends(0, 4, 'A'), ...ends(0, 4, 'B')]);
  expect(log).toHaveBeenCalledWith(expect.objectContaining({ message: 'temporary' }), 'AbtestService');
  expect(await result(id)).toMatchObject({ status: 'running', evaluations: [] });
  await append(ends(4, 4, 'A'));
  expect(await result(id)).toMatchObject({ status: 'running', evaluations: [{ look: 1, final: false }], finishedAt: null });
  expect(comparison.mock.calls[1][0]).toEqual(comparison.mock.calls[0][0]);
  await append(ends(4, 3, 'B'));
  expect(comparison).toHaveBeenCalledTimes(2);
  await append(ends(7, 1, 'B'));
  expect((await result(id)).status).toBe('held');
});

it('retries a failed look on a fully skipped simulator replay without recording another question or sale', async () => {
  const { id } = await start();
  vi.spyOn(Logger, 'error').mockImplementation(() => {});
  const compare = vi.spyOn(app.get(AnalyticsApi), 'compare').mockImplementationOnce(() => { throw new Error('temporary'); });
  const traffic = (['A', 'B'] as const).flatMap(arm =>
    Array.from({ length: 4 }, (_, i) => event(id, arm, arm + i, 'buy', 10)));
  traffic.unshift({ ...event(id, 'A', 'A0', 'ask'), text: 'Which size?' });
  const post = (rows: ShopEventInput[]) => api().post('/api/tracking/events?oncePerSession=true').send(rows).expect(200);
  const stored = () => api().get('/api/experiments/' + id + '/events').expect(200);
  const first = await post(traffic);
  expect(first.body.accepted).toHaveLength(9);
  expect(await result(id)).toMatchObject({ finished: { A: 4, B: 4 }, evaluations: [] });
  const original = (await stored()).body;

  // Assignment may have changed by the time the client retries these sessions.
  const replay = await post(traffic.map(e => ({ ...e, experimentId: null, arm: null })));
  expect(replay.body).toEqual({ accepted: [], rejected: [], skipped: traffic.length });
  expect(compare).toHaveBeenCalledTimes(2);
  expect(compare.mock.calls[1]).toEqual(compare.mock.calls[0]);
  expect(await result(id)).toMatchObject({ evaluations: [{ look: 1, comparison: {
    a: { sessions: 4, askers: 1, revenue: 40 }, b: { sessions: 4, askers: 0, revenue: 40 },
  } }] });
  await post(traffic);
  expect(compare).toHaveBeenCalledTimes(2);
  expect((await stored()).body).toEqual(original);
  const log: LoggedEvent[] = (await api().get('/api/events')).body;
  expect(log.filter(e => e.name === EVENTS.questionAsked)).toHaveLength(1);
  expect(log.filter(e => e.name === EVENTS.experimentEvaluated)).toHaveLength(1);
  expect(log.filter(e => e.name === EVENTS.eventsAppended).at(-1)?.payload).toEqual({ count: 0, experimentIds: [id] });
});

it('counts purchases once when a terminal batch is replayed before the other arm finishes', async () => {
  vi.stubEnv('SHLOOP_BUYERS_PER_ARM', '20');
  const { id } = await start();
  const purchases = (arm: Arm) => Array.from({ length: 20 }, (_, i) => event(id, arm, arm + i, 'buy', 20));
  const a = purchases('A'), b = purchases('B');
  await append([...a, ...b.slice(0, -1)]);
  await append(a);
  expect((await result(id)).evaluations).toEqual([]);
  await append(b.slice(-1));
  expect(await result(id)).toMatchObject({ status: 'running', evaluations: [{
    look: 1, final: false, decision: { outcome: 'hold' },
    comparison: { a: { sessions: 20, revenue: 400 }, b: { sessions: 20, revenue: 400 } },
  }] });
});

it('demotes a conversion win when revenue per shopper breaches the one-sided guardrail', async () => {
  vi.stubEnv('SHLOOP_BUYERS_PER_ARM', '100');
  const option: Patch = { type: 'add_option_group', id: 'patch', productId: 'thermal_top',
    payload: { id: 'colour', label: 'Colour', values: [{ id: 'blue', label: 'Blue', surcharge: 0 }], required: false } };
  const { id } = await start('offer', [option]);
  const apply = vi.spyOn(app.get(StoreApi), 'apply');
  const traffic = (['A', 'B'] as const).flatMap(arm => Array.from({ length: 100 }, (_, i) => {
    const buy = i < (arm === 'A' ? 20 : 50);
    return event(id, arm, arm + i, buy ? 'buy' : 'leave', buy ? (arm === 'A' ? 100 : 10) : 0);
  }));
  await append(traffic);
  const demoted = await result(id);
  expect(demoted).toMatchObject({ status: 'demoted', kind: 'conversion', comparison: { a: { cvr: 0.2 }, b: { cvr: 0.5 } } });
  expect(demoted.decision?.reasons.join(' ')).toContain('revenuePerSession');
  expect(apply).not.toHaveBeenCalled();
});

it('assigns across disjoint audiences, includes bundle items, and keeps twins opposite and sticky', async () => {
  const content = fixtures.proposal.proposal.patches[0];
  if (content.type !== 'update_content') throw new Error('Expected fixture content patch');
  const bundle = await start('bundle_content', [{ ...content, productId: 'bundle_starter' }]);
  const other = await start('other', [{ ...content, productId: 'fleece_leggings' }]);
  expect(other.status).toBe('running');
  const buyers = [{ buyerId: 'left', pairId: 'twins', productId: 'wool_socks' },
    { buyerId: 'right', pairId: 'twins', productId: 'fleece_leggings' },
    { buyerId: 'left', productId: 'fleece_leggings' }, { buyerId: 'outside', productId: 'unrelated' },
    { buyerId: 'ordinary', productId: 'fleece_leggings' }];
  const { body } = await api().post('/api/experiments/assign').send({ buyers });
  const [left, right, repeat, outside, ordinary] = body.assignments;
  expect(left.experimentId).toBe(bundle.id);
  expect(right).toMatchObject({ experimentId: bundle.id, arm: left.arm === 'A' ? 'B' : 'A' });
  expect(repeat).toEqual(left);
  expect(outside).toMatchObject({ experimentId: null, arm: null });
  expect(ordinary.experimentId).toBe(other.id);
});

it.each(['promoted', 'demoted'] as const)('can finish %s on new evidence at the second cumulative look', async status => {
  vi.stubEnv('SHLOOP_BUYERS_PER_ARM', '10');
  const { id } = await start();
  const asksIn = status === 'promoted' ? 'A' : 'B';
  const traffic: ShopEventInput[] = [];
  for (let i = 0; i < 20; i++) {
    for (const arm of ['A', 'B'] as const) {
      if (i >= 10 && arm === asksIn) traffic.push(event(id, arm, arm + i, 'ask'));
      traffic.push(event(id, arm, arm + i, 'buy', 10));
    }
  }
  await append(traffic);
  const test = await result(id);
  expect(test.status).toBe(status);
  expect(test.evaluations?.map(e => [e.look, e.final, e.comparison.a.sessions])).toEqual([[1, false, 10], [2, true, 20]]);
  expect(test.evaluations?.[0].decision.outcome).toBe('hold');
});

it('carries pair ids from the HTTP event payload into the exact test', async () => {
  vi.stubEnv('SHLOOP_BUYERS_PER_ARM', '100');
  const { id } = await start();
  const traffic: ShopEventInput[] = [];
  for (let i = 0; i < 100; i++) {
    const pairId = 'twins_' + i;
    for (const arm of ['A', 'B'] as const) {
      const sessionId = arm + i;
      if (i < 3 || (arm === 'A' && i < 14)) traffic.push({ ...event(id, arm, sessionId, 'ask'), pairId });
      traffic.push({ ...event(id, arm, sessionId, 'buy', 10), pairId });
    }
  }
  await append(traffic);
  expect(await result(id)).toMatchObject({ status: 'promoted', comparison: {
    primary: { pairs: 100, method: 'exact_mcnemar', a: 0.14, b: 0.03, pValue: 2 ** -10 },
  } });
});
