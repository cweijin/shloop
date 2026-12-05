import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { scenarioPages } from '../scripts/simulation/scenarios.js';
import { AppModule } from '../src/app.module.js';
import { AbtestService } from '../src/abtest/abtest.service.js';
import { LlmService } from '../src/common/llm.service.js';
import { fixtures } from '../src/contracts/fixture-data.js';
import { StoreApi, type Patch } from '../src/contracts/index.js';

let app: INestApplication;
let dir: string;
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'shloop-winter-swaps-'));
  vi.stubEnv('SHLOOP_STATE_DIR', dir);
  vi.stubEnv('SHLOOP_PACK', 'winter_demo');
  const module = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(LlmService).useValue({ enabled: false }).compile();
  app = module.createNestApplication();
  app.setGlobalPrefix('api');
  await app.init();
});
afterEach(async () => {
  await app?.close();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

it.each(['swap', 'bundle', 'live swap'] as const)('reserves W07 for the first trial (%s)', async first => {
  const store = app.get(StoreApi);
  const control = store.snapshot();
  const swap = scenarioPages('swap', control, store.rules()).patch;
  const bundle = scenarioPages('bundle', control, store.rules()).patch;
  if (swap.type !== 'add_option_group') throw new Error('Expected a swap option group');
  let testedSwap: Patch = swap;
  if (first === 'live swap') {
    store.apply([swap], 'Publish the sock swap');
    testedSwap = { id: 'rename_set', type: 'update_content', productId: swap.productId,
      payload: { field: 'name', value: 'Legs Warm Set with sock choice' } };
  }
  const create = (patch: Patch) => app.get(AbtestService).create({ ...fixtures.proposal.proposal, id: patch.id, patches: [patch] });
  const active = create(first === 'bundle' ? bundle : testedSwap);
  const crew = control.products.find(p => p.facts.sku === 'W07')!;
  const { body } = await request(app.getHttpServer()).post('/api/experiments/assign')
    .send({ sessionId: 'crew_visitor', productId: crew.id }).expect(201);
  expect(body?.experimentId).toBe(active.id);
  expect(create(first === 'bundle' ? testedSwap : bundle).status).toBe('queued');
});

it.each(['swap', 'colour'] as const)('counts both option reason spellings from assigned component shoppers in %s', async name => {
  vi.stubEnv('SHLOOP_BUYERS_PER_ARM', '4');
  const http = request(app.getHttpServer());
  const store = app.get(StoreApi);
  const { patch } = scenarioPages(name, store.snapshot(), store.rules());
  if (patch.type !== 'add_option_group') throw new Error('Expected a selectable option');
  const component = store.snapshot().products.find(p => p.id === patch.productId)!.bundle!.items[0].productId;
  const trial = app.get(AbtestService).create({ ...fixtures.proposal.proposal, id: patch.id, patches: [patch] });
  const reasons = ['unclear:option_add', 'unclear:bundle_swap', 'unclear:size', null];
  const buyers = reasons.flatMap((_, i) => [0, 1].map(twin => ({ buyerId: 'buyer_' + i + '_' + twin,
    pairId: 'pair_' + i, productId: component })));
  const { body: { assignments } } = await http.post('/api/experiments/assign').send({ buyers }).expect(201);
  const events = buyers.flatMap((buyer, i) => {
    expect(assignments[i].experimentId).toBe(trial.id);
    const visit = { sessionId: buyer.buyerId, productId: component, experimentId: trial.id, arm: assignments[i].arm, value: 0 };
    const reason = reasons[Math.floor(i / 2)];
    return [...(reason ? [{ ...visit, type: 'ask', text: 'Can I choose this option?', reason }] : []), { ...visit, type: 'leave' }];
  });
  await http.post('/api/tracking/events').send(events).expect(200);
  const result = app.get(AbtestService).get(trial.id);
  expect(result.finished).toEqual({ A: 4, B: 4 });
  expect(result.comparison?.guardrails?.find(g => g.metric === 'questionRate')).toMatchObject({ a: 0.5, b: 0.5 });
});
