import 'reflect-metadata';
import { Module, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { AgentModule } from '../src/agent/agent.module.js';
import { EventBusService } from '../src/common/event-bus.service.js';
import { LlmService } from '../src/common/llm.service.js';
import { PackService } from '../src/common/pack.service.js';
import { fixtures } from '../src/contracts/fixture-data.js';
import { EVENTS, FakeStoreApi, StoreApi, type Experiment, type ShopEvent, type ShopEventInput } from '../src/contracts/index.js';
import { readOptions } from '../scripts/simulation/options.js';
import { sendTraffic } from '../scripts/simulation/runner.js';
import { scenarioPages } from '../scripts/simulation/scenarios.js';
import { ShopClient } from '../scripts/simulation/shop-client.js';

@Module({}) class SuppliedProposals {}
let dir: string, app: INestApplication, client: ShopClient;
const pageViews = new FakeStoreApi();
async function boot() {
  const module = await Test.createTestingModule({ imports: [AppModule] })
    .overrideModule(AgentModule).useModule(SuppliedProposals)
    .overrideProvider(StoreApi).useValue(pageViews)
    .overrideProvider(LlmService).useValue({ enabled: false }).compile();
  app = module.createNestApplication({ logger: false });
  app.setGlobalPrefix('api');
  await app.listen(0, '127.0.0.1');
  client = new ShopClient(await app.getUrl());
}
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'shopper-traffic-test-'));
  vi.stubEnv('SHLOOP_STATE_DIR', dir);
  vi.stubEnv('SHLOOP_BUYERS_PER_ARM', '10');
  await boot();
});
afterEach(async () => {
  await app?.close();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await rm(dir, { recursive: true, force: true });
});

it('sends opposite-arm twins through the real evaluator and holds an FAQ-only change at both looks', async () => {
  vi.spyOn(pageViews, 'preview').mockImplementation(() => {
    const view = pageViews.snapshot();
    view.products[0].faq.push({ id: 'faq', q: 'What material?', a: 'Cotton blend.' });
    return view;
  });
  const proposal = structuredClone(fixtures.proposal.proposal);
  proposal.patches = [{ id: 'faq_patch', type: 'add_faq', productId: 'thermal_top', payload: { id: 'faq', q: 'What material?', a: 'Cotton blend.' } }];
  app.get(EventBusService).emit(EVENTS.proposalValidated, { proposal, verdict: fixtures.proposal.verdict });
  const opts = readOptions(['--buyers', '20', '--batch', '7', '--twins', '--product', 'W01']);
  expect((await sendTraffic(client, { ...opts, buyers: 7 })).visits).toBe(14);
  expect((await sendTraffic(client, { ...opts, buyers: 7 })).visits).toBe(0);
  expect((await client.request<Experiment[]>('/experiments'))[0].status).toBe('running');
  expect((await sendTraffic(client, opts)).visits).toBe(26);
  const [experiment] = await client.request<Experiment[]>('/experiments');
  expect(experiment.status).toBe('held');
  expect(experiment.evaluations?.map(e => [e.look, e.comparison.primary?.pairs, e.comparison.pValue])).toEqual([[1, 10, 1], [2, 20, 1]]);
  const events = await client.request<ShopEvent[]>('/experiments/' + experiment.id + '/events');
  for (let n = 0; n < 20; n++) {
    const pair = events.filter(e => e.pairId === 'sim_1_' + n);
    const signature = (arm: string) => pair.filter(e => e.arm === arm).map(e => [e.type, e.value, e.productId, e.text, e.reason]);
    expect(signature('A').length).toBeGreaterThan(1);
    expect(signature('B')).toEqual(signature('A'));
  }
  expect(await sendTraffic(client, { ...opts, batch: 3 })).toMatchObject({ visits: 0, buys: 0, asks: 0 });
  expect(await client.request('/tracking/events')).toHaveLength(events.length);
});

function startBundleExperiment() {
  vi.stubEnv('SHLOOP_PACK', 'winter_demo');
  vi.stubEnv('SHLOOP_BUYERS_PER_ARM', '100');
  const { store, products, policies, rules } = app.get(PackService).load();
  const control = { store, products, policies, versionId: 'v0' };
  const { patch, variant, landing, mix } = scenarioPages('bundle', control, rules);
  vi.spyOn(pageViews, 'snapshot').mockReturnValue(control);
  vi.spyOn(pageViews, 'preview').mockReturnValue(variant);
  const proposal = { ...fixtures.proposal.proposal, patches: [patch] };
  app.get(EventBusService).emit(EVENTS.proposalValidated, { proposal, verdict: fixtures.proposal.verdict });
  return { landing, mix };
}

it('keeps a dataset cohort from recording visits against a replacement experiment', async () => {
  const { landing } = startBundleExperiment();
  const [current] = await client.request<Experiment[]>('/experiments');
  const opts = readOptions(['--buyers', '2', '--twins', '--product', landing, '--experiment', 'old_trial']);
  await expect(sendTraffic(client, opts)).rejects.toThrow('Shopper assignment changed for experiment old_trial');
  expect(await client.request('/experiments/' + current.id + '/events')).toEqual([]);
  expect((await sendTraffic(client, { ...opts, experimentId: current.id, seed: 2 })).visits).toBe(4);
});

it('reports the recorded component-page bundle-price question rate in each arm of the first look', async () => {
  const { landing, mix } = startBundleExperiment();
  await sendTraffic(client, { buyers: 100, batch: 25, seed: 1, twins: true, product: landing, mix });

  const [test] = await client.request<Experiment[]>('/experiments');
  const recorded = await client.request<ShopEvent[]>('/experiments/' + test.id + '/events');
  const guardrail = test.evaluations?.[0].comparison.guardrails?.find(g => g.metric === 'questionRate');
  expect(test.finished).toEqual({ A: 100, B: 100 });
  for (const arm of ['A', 'B'] as const) {
    const asks = recorded.filter(e => e.arm === arm && e.type === 'ask');
    const priceAsks = asks.filter(e => e.reason === 'unclear:bundle_price' && e.productId === landing);
    const askers = new Set(priceAsks.map(e => e.sessionId)).size;
    expect(askers).toBe(arm === 'A' ? 9 : 3);
    expect(new Set(asks.map(e => e.sessionId)).size).toBeGreaterThan(askers);
    expect(guardrail?.[arm === 'A' ? 'a' : 'b']).toBe(askers / test.finished[arm]);
  }
});

it.each([
  { source: 'ordinary tracking', path: '/tracking/events', metadata: {} },
  { source: 'the simulator', path: '/tracking/events?oncePerSession=true', metadata: { reason: 'unclear:bundle_price' } },
])('demotes a conversion win when bundle enquiries increase through $source', async ({ path, metadata }) => {
  const { landing } = startBundleExperiment();
  const [{ id }] = await client.request<Experiment[]>('/experiments');
  const text = 'I need one pair of thermal long johns and two pairs of crew socks. Can I get a set price for those three?';
  const events: ShopEventInput[] = [];
  for (const arm of ['A', 'B'] as const) {
    for (let i = 0; i < 100; i++) {
      const visit = { experimentId: id, arm, sessionId: arm + i, productId: landing };
      if (arm === 'B' && i < 40) events.push({ ...visit, type: 'ask', value: 0, text, ...metadata });
      if (arm === 'A' && i === 0) {
        events.push({ ...visit, productId: 'thermal_duo', type: 'ask', value: 0, text, ...metadata });
      }
      const bought = i < (arm === 'A' ? 20 : 50);
      events.push({ ...visit, type: bought ? 'buy' : 'leave', value: bought ? 49 : 0 });
    }
  }
  expect(await client.request(path, events)).toMatchObject({ rejected: [] });
  const test = await client.request<Experiment>('/experiments/' + id);
  expect(test.comparison?.guardrails?.find(g => g.metric === 'questionRate')).toMatchObject({ a: 0, b: 0.4 });
  expect(test).toMatchObject({ status: 'demoted', comparison: { a: { cvr: 0.2 }, b: { cvr: 0.5 } } });
  expect(test.decision?.reasons.join(' ')).toContain('questionRate guardrail breached');
});

it('runs the CLI against live pages, handles large batches, and skips replayed visits after a server restart', async () => {
  const cli = async (seed: number, count: number) => {
    const { stdout } = await promisify(execFile)(process.execPath, ['--import', 'tsx', 'scripts/simulate.ts', '--api', await app.getUrl(),
      '--buyers', String(count), '--batch', String(count), '--product', 'W04', '--seed', String(seed), '--mix', 'simple_buyer=100'],
    { cwd: join(import.meta.dirname, '..') });
    return JSON.parse(stdout);
  };
  expect(await cli(3, 400)).toMatchObject({ visits: 400, skippedEvents: 0 });
  const events = await client.request<ShopEvent[]>('/tracking/events');
  expect(events.every(e => e.arm === null && e.experimentId === null)).toBe(true);
  await app.close();
  await boot();
  expect(await cli(3, 400)).toMatchObject({ visits: 0, skippedEvents: events.length });
  expect(await cli(4, 5)).toMatchObject({ visits: 5, skippedEvents: 0 });
});

it('refetches live pages every batch and judges changed text again', async () => {
  const control = pageViews.snapshot();
  const changed = structuredClone(control);
  changed.products[0].description = 'Cotton blend for cold weather.';
  const snapshot = vi.spyOn(pageViews, 'snapshot').mockReturnValueOnce(control).mockReturnValue(changed);
  const opts = readOptions(['--buyers', '50', '--batch', '25', '--product', 'thermal_top', '--mix', 'unsure_buyer=100']);
  await sendTraffic(client, opts);
  expect(snapshot).toHaveBeenCalledTimes(2);
  const events = await client.request<ShopEvent[]>('/tracking/events');
  const asks = events.filter(e => e.type === 'ask');
  expect(asks.length).toBeGreaterThan(0);
  expect(asks.every(e => Number(e.sessionId.split('_').at(-1)) < 25)).toBe(true);
});

it('uses a fresh seed each continuous round and finishes cleanly on Ctrl+C', async () => {
  const child = spawn(process.execPath, ['--import', 'tsx', 'scripts/simulate.ts', '--api', await app.getUrl(),
    '--forever', '--every', '0.1', '--batch', '3', '--seed', '71', '--twins'], { cwd: join(import.meta.dirname, '..') });
  const closed = once(child, 'close');
  const rounds: { seed: number; visits: number }[] = [];
  try {
    for await (const line of createInterface({ input: child.stdout })) {
      rounds.push(JSON.parse(line));
      if (rounds.length === 2) child.kill('SIGINT');
    }
    expect((await closed)[0]).toBe(0);
    expect(rounds.map(r => [r.seed, r.visits])).toEqual([[71, 6], [72, 6]]);
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill();
  }
});
