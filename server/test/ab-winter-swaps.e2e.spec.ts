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
