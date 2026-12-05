import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Test } from '@nestjs/testing';
import { type INestApplication } from '@nestjs/common';
import request from 'supertest';
import { EventEmitter2, EventEmitterModule } from '@nestjs/event-emitter';
import { CommonModule } from '../common/common.module.js';
import { StoreModule } from './store.module.js';
import { fixtures } from '../contracts/fixture-data.js';
import { EVENTS, StoreApi, type Decision } from '../contracts/index.js';

describe('merchant store API', () => {
  let app: INestApplication;
  beforeAll(async () => {
    vi.stubEnv('LLM_API_KEY', '');
    const module = await Test.createTestingModule({
      imports: [EventEmitterModule.forRoot(), CommonModule, StoreModule],
    }).compile();
    app = module.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
  });
  afterAll(async () => {
    await app?.close();
    vi.unstubAllEnvs();
  });

  it('previews without publishing, records one promotion, and can restore either snapshot', async () => {
    const http = app.getHttpServer();
    const base = app.get(StoreApi).snapshot();
    const product = base.products[0];
    const winner = structuredClone(fixtures.experiments[0]);
    winner.proposal.patches = [
      {
        id: 'title',
        type: 'update_content',
        productId: product.id,
        payload: { field: 'name', value: 'Updated crew top' },
      },
    ];
    const preview = await request(http)
      .post('/api/store/preview')
      .send({ patches: winner.proposal.patches })
      .expect(201);
    expect(preview.body.products[0].name).toBe('Updated crew top');
    expect(app.get(StoreApi).snapshot()).toEqual(base);
    const decision: Decision = { outcome: 'promote', reasons: ['Test won'] };
    const bus = app.get(EventEmitter2);
    bus.emit(EVENTS.experimentDecided, { experiment: winner, decision });
    bus.emit(EVENTS.experimentDecided, { experiment: winner, decision });
    const history = await request(http).get('/api/store/versions').expect(200);
    expect(history.body).toHaveLength(1);
    expect((await request(http).post('/api/store/versions/v0/rollback').expect(201)).body).toEqual(base);
    const restored = await request(http)
      .post('/api/store/versions/' + history.body[0].id + '/rollback')
      .expect(201);
    expect(restored.body.products[0].name).toBe('Updated crew top');
  });
  it('returns a client error for malformed patches and missing versions', async () => {
    await request(app.getHttpServer())
      .post('/api/store/preview')
      .send({ patches: [null] })
      .expect(400);
    await request(app.getHttpServer()).post('/api/store/versions/missing/rollback').expect(404);
  });
});
