import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ShopEvent, ShopEventInput } from '../contracts/index.js';
import { TrackingModule } from './tracking.module.js';

const route = '/api/tracking/events';
let app: INestApplication;
let dir: string;

async function startTracking() {
  const module = await Test.createTestingModule({ imports: [TrackingModule] })
    .useMocker(() => ({ emit: vi.fn() })).compile();
  app = module.createNestApplication();
  app.setGlobalPrefix('api');
  await app.init();
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'shloop-tracking-'));
  vi.stubEnv('SHLOOP_STATE_DIR', dir);
  await startTracking();
});

afterEach(async () => {
  await app?.close();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

const event: ShopEventInput = {
  sessionId: 'shopper_1', type: 'view', productId: null, experimentId: null, arm: null,
  value: 0, at: '2026-12-05T02:00:00Z',
};
const api = () => request(app.getHttpServer());

it('pages in append order across tied timestamps, late arrivals and a restart', async () => {
  await api().get(route + '/changes').expect(200, []);
  const response = await api().post(route).send([event, event, { ...event, at: '2026-12-01T00:00:00Z' }]).expect(200);
  const rows: ShopEvent[] = response.body.accepted;
  expect(rows).toHaveLength(3);
  await api().get(route + '/changes').query({ limit: 2 }).expect(200, rows.slice(0, 2));
  await api().get(route + '/changes').query({ after: rows[0].id, limit: 1 }).expect(200, rows.slice(1, 2));
  await app.close();
  await startTracking();
  await api().get(route + '/changes').query({ after: rows[1].id, limit: 2 }).expect(200, rows.slice(2));
  await api().get(route + '/changes').query({ after: rows[2].id }).expect(200, []);
  await api().get(route).expect(200, rows);

  await app.close();
  rmSync(join(dir, 'shop-events.jsonl'));
  await startTracking();
  await api().get(route + '/changes').query({ after: rows[2].id }).expect(410);
  await api().get(route + '/changes').expect(200, []);
});

it('bounds page sizes and rejects invalid limits', async () => {
  const response = await api().post(route).send(Array.from({ length: 101 }, () => event)).expect(200);
  const firstPage = response.body.accepted.slice(0, 100);
  await api().get(route + '/changes').expect(200, firstPage);
  await api().get(route + '/changes?limit=10000').expect(200, firstPage);
  await api().get(route + '/changes?limit=0').expect(200, []);
  for (const limit of ['-1', '1.5', 'abc']) await api().get(route + '/changes').query({ limit }).expect(400);
});
