import 'reflect-metadata';
import { type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { EventBusService } from '../src/common/event-bus.service.js';
import { LlmService } from '../src/common/llm.service.js';
import { EVENTS } from '../src/contracts/index.js';

describe('fixture-backed API', () => {
  let app: INestApplication;
  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(LlmService).useValue({ enabled: false }).compile();
    app = module.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
  });
  afterAll(async () => { await app?.close(); });

  it('serves four products through the store token', async () => {
    const { body } = await request(app.getHttpServer()).get('/api/store').expect(200);
    expect(body.products).toHaveLength(4);
    expect(body.store.name).toBe('Kabus Travel Wear');
  });

  it('records event names and payloads through the wildcard listener', async () => {
    const payload = { count: 0, experimentIds: [] };
    app.get(EventBusService).emit(EVENTS.eventsAppended, payload);
    const { body } = await request(app.getHttpServer()).get('/api/events').expect(200);
    expect(body).toContainEqual(expect.objectContaining({ name: EVENTS.eventsAppended, payload }));
  });

  it('returns JSON null when there is no running experiment', async () => {
    const response = await request(app.getHttpServer()).post('/api/experiments/assign')
      .send({ sessionId: 'smoke', productId: 'thermal_top' }).expect(201);
    expect(JSON.parse(response.text)).toBeNull();
  });
});
