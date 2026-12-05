import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Test } from '@nestjs/testing';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AbtestService } from './abtest.service.js';
import { AppModule } from '../app.module.js';
import { EventBusService } from '../common/event-bus.service.js';
import { LlmService } from '../common/llm.service.js';
import { AnalyticsApi, EVENTS, StoreApi, type Experiment, type ShopEventInput } from '../contracts/index.js';

let app: INestApplication;
let dir: string;
const api = () => request(app.getHttpServer());

async function boot(beforeInit?: (app: INestApplication) => void) {
  const module = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(LlmService).useValue({ enabled: false }).compile();
  app = module.createNestApplication({ logger: false });
  beforeInit?.(app);
  await app.init();
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'shloop-recovery-'));
  vi.stubEnv('SHLOOP_STATE_DIR', dir);
  vi.stubEnv('SHLOOP_PACK', 'winter_demo');
  vi.stubEnv('SHLOOP_THRESHOLD', '5');
  vi.stubEnv('SHLOOP_BUYERS_PER_ARM', '10');
  await boot();
});
afterEach(async () => {
  await app.close();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

async function postEvents(events: ShopEventInput[]) {
  const { body } = await api().post('/tracking/events').send(events).expect(200);
  expect(body.rejected).toEqual([]);
}

async function startTrial(): Promise<Experiment> {
  const baseline = Array.from({ length: 20 }, (_, i) => ({
    sessionId: 'baseline_' + i, productId: 'thermal_top', experimentId: null, arm: null, value: 0,
  }));
  await postEvents(baseline.flatMap(visit => [{ ...visit, type: 'ask' }, { ...visit, type: 'leave' }]));
  const questions = Array.from({ length: 5 }, (_, i) => ({ id: 'q_' + i, customerId: 'buyer_' + i,
    enquiryId: 'enquiry_' + i, productId: 'thermal_top', text: 'How warm is the Thermal Crew Top?',
    at: '2026-12-05T00:00:00.000Z' }));
  await api().post('/agent/messages').send(questions).expect(201);
  const trials = (await api().get('/experiments')).body;
  expect(trials).toHaveLength(1);
  return trials[0];
}

async function finishLook(experiment: Experiment, look: number, asks: 'both' | 'A' | 'none') {
  const events: ShopEventInput[] = [];
  for (let i = 0; i < experiment.target; i++) {
    for (const arm of ['A', 'B'] as const) {
      const visit = { sessionId: arm + '_' + look + '_' + i, experimentId: experiment.id, arm,
        productId: 'thermal_top', value: 0 };
      if (asks === 'both' || asks === arm) events.push({ ...visit, type: 'ask', text: 'Can I collect this top in Puchong?' });
      events.push({ ...visit, type: 'leave' });
    }
  }
  await postEvents(events);
}

const trial = async (id: string): Promise<Experiment> => (await api().get('/experiments/' + id).expect(200)).body;
const history = async () => (await api().get('/agent/history').expect(200)).body;
const assign = async (buyerId: string, productId: string) => (await api().post('/experiments/assign')
  .send({ buyers: [{ buyerId, pairId: 'interrupted_pair', productId }] }).expect(201)).body.assignments[0];

it('restores the open first hold and assignments, then replays an interrupted final delivery without remeasurement or a second retry', async () => {
  const first = await startTrial();
  const left = await assign('left_twin', 'thermal_top');
  expect(left.experimentId).toBe(first.id);
  await finishLook(first, 1, 'both');
  const interim = await trial(first.id);
  expect(interim).toMatchObject({ status: 'running', finished: { A: 10, B: 10 }, evaluations: [{ look: 1, final: false }] });
  const compare = vi.fn();
  const onDecision = vi.fn();
  const observe = (instance: INestApplication) => {
    vi.spyOn(instance.get(AnalyticsApi), 'compare').mockImplementation((...args) => {
      compare();
      throw new Error('Unexpected measurement during recovery: ' + args[1]);
    });
    instance.get(EventEmitter2).on(EVENTS.experimentDecided, onDecision);
  };
  await app.close();
  await boot(observe);
  expect(await trial(first.id)).toEqual(interim);
  expect(compare).not.toHaveBeenCalled();
  expect(onDecision).not.toHaveBeenCalled();
  expect(await history()).toMatchObject([{ experimentId: first.id, evaluations: [{ look: 1 }] }]);
  expect((await history())[0].lesson).toBeUndefined();
  expect(await assign('left_twin', 'other_product')).toEqual(left);
  expect(await assign('right_twin', 'other_product')).toMatchObject({ experimentId: first.id, arm: left.arm === 'A' ? 'B' : 'A' });

  vi.mocked(app.get(AnalyticsApi).compare).mockRestore();
  // Interrupt both notifications after the durable terminal write.
  const bus = app.get(EventBusService);
  const originalEmit = bus.emit.bind(bus);
  vi.spyOn(bus, 'emit').mockImplementation((name, payload) => {
    if (name !== EVENTS.experimentEvaluated) originalEmit(name, payload);
  });
  vi.spyOn(app.get(EventEmitter2), 'emitAsync').mockImplementationOnce(() => new Promise(() => {}));
  await finishLook(first, 2, 'none');
  const final = await trial(first.id);
  const frozen = structuredClone(app.get(AbtestService).get(first.id));
  expect(final.evaluations?.map(e => [e.look, e.final])).toEqual([[1, false], [2, true]]);
  expect(final).toMatchObject({ status: 'held', decision: { outcome: 'hold' } });
  expect((await history())[0].lesson).toBeUndefined();
  expect((await history())[0].evaluations).toHaveLength(1);
  expect(onDecision).not.toHaveBeenCalled();
  await app.close();

  await boot(instance => {
    observe(instance);
    // Leave delivery unacknowledged even after the real agent saves the outcome.
    instance.get(EventEmitter2).on(EVENTS.experimentDecided, () => new Promise(() => {}));
  });
  await vi.waitFor(async () => expect(await history()).toHaveLength(2));
  expect(onDecision.mock.calls[0][0]).toEqual({ experiment: frozen, decision: frozen.decision });
  const retried = await history();
  expect(retried[0]).toMatchObject({ experimentId: first.id, lesson: { at: final.finishedAt, decision: final.decision },
    evaluations: [{ look: 1 }, { look: 2 }] });
  expect(retried[1].proposal.attempt).toBe(2);
  await app.close();
  await boot(observe);
  // Waiting for the serial agent queue includes processing the repeated terminal event.
  await api().post('/agent/messages').send([]).expect(201);
  expect(onDecision).toHaveBeenCalledTimes(2);
  expect(await history()).toEqual(retried);
  expect(await trial(first.id)).toEqual(final);
  expect(compare).not.toHaveBeenCalled();
});

it('keeps an acknowledged promotion in history without publishing it again at startup', async () => {
  const first = await startTrial();
  await finishLook(first, 1, 'A');
  const final = await trial(first.id);
  expect(final.status).toBe('promoted');
  await vi.waitFor(async () => expect((await history())[0].lesson.publishedVersionId).toBeTruthy());
  await app.close();
  const decisions = vi.fn();
  await boot(instance => { instance.get(EventEmitter2).on(EVENTS.experimentDecided, decisions); });
  expect(await trial(first.id)).toEqual(final);
  expect(decisions).not.toHaveBeenCalled();
});

it.each(['running', 'promoted'] as const)('isolates a %s trial when another pack shares the store ID and v0', async status => {
  const first = await startTrial();
  if (status === 'promoted') {
    vi.spyOn(app.get(EventEmitter2), 'emitAsync').mockImplementationOnce(() => new Promise(() => {}));
    await finishLook(first, 1, 'A');
  }
  const frozen = await trial(first.id);
  expect(frozen.status).toBe(status);
  if (process.platform !== 'win32') {
    expect(statSync(join(dir, 'abtest', 'kabus', 'winter_demo.jsonl')).mode & 0o777).toBe(0o600);
  }
  await app.close();
  vi.stubEnv('SHLOOP_PACK', 'winter');
  const decisions = vi.fn();
  await boot(instance => { instance.get(EventEmitter2).on(EVENTS.experimentDecided, decisions); });
  expect(app.get(StoreApi).snapshot().versionId).toBe('v0');
  expect((await api().get('/experiments').expect(200)).body).toEqual([]);
  expect(await assign('different_pack', 'thermal_top')).toMatchObject({ experimentId: null });
  expect(decisions).not.toHaveBeenCalled();

  await app.close();
  vi.stubEnv('SHLOOP_PACK', 'winter_demo');
  await boot(instance => { instance.get(EventEmitter2).on(EVENTS.experimentDecided, decisions); });
  expect(await trial(first.id)).toEqual(frozen);
  expect(decisions).toHaveBeenCalledTimes(status === 'promoted' ? 1 : 0);
});

it.each(['running', 'promoted'] as const)('checks the actual tested page at boot before resuming a %s trial on the same version ID', async status => {
  const first = await startTrial();
  if (status === 'promoted') {
    vi.spyOn(app.get(EventEmitter2), 'emitAsync').mockImplementationOnce(() => new Promise(() => {}));
    await finishLook(first, 1, 'A');
  }
  await app.close();
  const decisions = vi.fn();
  await boot(instance => {
    const store = instance.get(StoreApi);
    const live = store.snapshot();
    live.products.find(p => p.id === 'thermal_top')!.description += ' The tested page changed during shutdown.';
    vi.spyOn(store, 'snapshot').mockImplementation(() => structuredClone(live));
    instance.get(EventEmitter2).on(EVENTS.experimentDecided, decisions);
  });
  if (status === 'running') {
    expect(await trial(first.id)).toMatchObject({ status: 'held', decision: { outcome: 'hold' } });
    expect(decisions.mock.calls[0][0].decision.outcome).toBe('hold');
  } else {
    expect(await trial(first.id)).toMatchObject({ status: 'promoted' });
    expect(decisions).not.toHaveBeenCalled();
    expect(app.get(StoreApi).versions()).toHaveLength(0);
    await app.close();
    await boot(instance => { instance.get(EventEmitter2).on(EVENTS.experimentDecided, decisions); });
    expect(decisions).toHaveBeenCalledTimes(1);
    expect(decisions.mock.calls[0][0].decision.outcome).toBe('promote');
  }
});

it('stops a failed page judgment, durably releases the buyer to its successor and never replays a statistical verdict', async () => {
  const first = await startTrial();
  expect(await assign('previous_buyer', 'thermal_top')).toMatchObject({ experimentId: first.id });
  const abtest = app.get(AbtestService);
  const next = abtest.create({ ...first.proposal, id: 'queued_sibling' });
  expect(next.status).toBe('queued');
  const decide = vi.spyOn(app.get(AnalyticsApi), 'decide');
  const decisions = vi.fn();
  app.get(EventEmitter2).on(EVENTS.experimentDecided, decisions);
  let requested!: () => void, reject!: (error: Error) => void;
  const started = new Promise<void>(resolve => { requested = resolve; });
  const waiting = new Promise<never>((_, fail) => { reject = fail; });
  const json = vi.fn().mockResolvedValueOnce({ answered: true, quote: 'Machine wash' })
    .mockImplementationOnce(() => { requested(); return waiting; });
  Object.assign(app.get(LlmService), { enabled: true, agentRoutes: true, mode: 'required', json });
  const page = { experimentId: first.id, name: 'Thermal Crew Top', description: 'Machine wash cold.', need: 'care' };
  await api().post('/experiments/page-answers').send(page).expect(200);
  const failure = api().post('/experiments/page-answers').send({ ...page, description: '' }).expect(503).then(r => r.body);
  await started;
  await finishLook(first, 1, 'both');
  expect(decide).toHaveBeenCalledOnce();
  decide.mockClear();
  reject(new Error('private model input'));
  expect(await failure).toMatchObject({ status: 'model_failed', errorClass: 'provider_error' });
  const failed = (await api().get('/experiments/' + first.id).expect(200)).body;
  expect(failed).toMatchObject({ status: 'model_failed', decision: null, judging: { astra: 1, keywords: 0, failures: 1 },
    evaluations: [{ look: 1, final: false }],
    modelFailure: { status: 'model_failed', stage: 'page_judgment', errorClass: 'provider_error' } });
  expect((await trial(next.id)).status).toBe('running');
  abtest.onEvents({ count: 1, experimentIds: [first.id] });
  expect(decide).not.toHaveBeenCalled();
  await app.close();

  await boot(instance => { instance.get(EventEmitter2).on(EVENTS.experimentDecided, decisions); });
  expect(await trial(first.id)).toEqual(failed);
  await api().get('/experiments/' + first.id + '/page-answers').expect(200, { astra: 1, generic: 0, keyword: 0, failed: 1 });
  expect((await history())[0].lesson).toBeUndefined();
  expect(await assign('previous_buyer', 'thermal_top')).toMatchObject({ experimentId: next.id });
  expect(app.get(StoreApi).versions()).toHaveLength(0);
  expect(decisions).not.toHaveBeenCalled();
  expect(json).toHaveBeenCalledTimes(2);
});
