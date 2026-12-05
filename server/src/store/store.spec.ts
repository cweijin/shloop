import 'reflect-metadata';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Test } from '@nestjs/testing';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type INestApplication } from '@nestjs/common';
import request from 'supertest';
import { EventEmitter2, EventEmitterModule } from '@nestjs/event-emitter';
import { CommonModule } from '../common/common.module.js';
import { StoreModule } from './store.module.js';
import { fixtures } from '../contracts/fixture-data.js';
import { EVENTS, StoreApi, type Decision } from '../contracts/index.js';

describe('merchant store API', () => {
  let app: INestApplication;
  let stateDir: string;
  async function boot() {
    const module = await Test.createTestingModule({
      imports: [EventEmitterModule.forRoot(), CommonModule, StoreModule],
    }).compile();
    app = module.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
  }
  beforeEach(async () => {
    stateDir = mkdtempSync(join(tmpdir(), 'shloop-store-'));
    vi.stubEnv('SHLOOP_STATE_DIR', stateDir);
    vi.stubEnv('LLM_API_KEY', '');
    await boot();
  });
  afterEach(async () => {
    await app?.close();
    vi.unstubAllEnvs();
    rmSync(stateDir, { recursive: true, force: true });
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
    const previousWinner = await request(http).get('/api/store/versions/' + history.body[0].id + '/snapshot').expect(200);
    expect(previousWinner.body.products[0].name).toBe('Updated crew top');
    expect((await request(http).get('/api/store/versions/v0/snapshot').expect(200)).body).toEqual(base);
    await request(http).get('/api/store/versions/missing/snapshot').expect(404);
    expect(app.get(StoreApi).snapshot()).toEqual(base);
    const restored = await request(http)
      .post('/api/store/versions/' + history.body[0].id + '/rollback')
      .expect(201);
    expect(restored.body.products[0].name).toBe('Updated crew top');
  });

  it('keeps the restored catalog live when a promotion arrives after rollback', () => {
    const store = app.get(StoreApi);
    const bus = app.get(EventEmitter2);
    const base = store.snapshot();
    const productId = base.products[0].id;
    const control = store.apply([{
      id: 'rename', type: 'update_content', productId,
      payload: { field: 'name', value: 'Renamed crew top' },
    }], 'Rename the product');
    const experiment = structuredClone(fixtures.experiments[0]);
    experiment.controlVersionId = control.id;
    experiment.proposal.patches = [{
      id: 'describe', type: 'update_content', productId,
      payload: { field: 'description', value: 'Tested description' },
    }];
    expect(store.preview(experiment.proposal.patches).products[0]).toMatchObject({
      name: 'Renamed crew top', description: 'Tested description',
    });

    store.rollback(base.versionId);
    const decision: Decision = { outcome: 'promote', reasons: ['Test won'] };
    bus.emit(EVENTS.experimentDecided, { experiment, decision });
    expect(store.snapshot()).toEqual(base);
    expect(store.versions()).toEqual([control]);

    // Replaying the stale decision after restoring its control still requires a fresh test.
    const restored = store.rollback(control.id);
    bus.emit(EVENTS.experimentDecided, { experiment, decision });
    expect(store.snapshot()).toEqual(restored);
    expect(store.versions()).toEqual([control]);
  });

  it('returns a client error for malformed patches and missing versions', async () => {
    await request(app.getHttpServer())
      .post('/api/store/preview')
      .send({ patches: [null] })
      .expect(400);
    await request(app.getHttpServer()).post('/api/store/versions/missing/rollback').expect(404);
  });

  it('restores the live page and selected rollback and processes a replayed win only once', async () => {
    const initial = app.get(StoreApi).snapshot();
    const experiment = structuredClone(fixtures.experiments[0]);
    experiment.controlVersionId = initial.versionId;
    experiment.proposal.patches = [{ type: 'update_content', id: 'name', productId: initial.products[0].id,
      payload: { field: 'name', value: 'Published name' } }];
    const emit = () => app.get(EventEmitter2).emit(EVENTS.experimentDecided,
      { experiment, decision: { outcome: 'promote', reasons: ['Measured lift'] } });
    emit();
    const published = app.get(StoreApi).snapshot();
    expect(published.products[0].name).toBe('Published name');
    const versions = app.get(StoreApi).versions();
    await app.close(); await boot();
    expect(app.get(StoreApi).snapshot()).toEqual(published);
    expect(app.get(StoreApi).versions()).toEqual(versions);
    app.get(StoreApi).rollback(initial.versionId);
    await app.close(); await boot();
    emit();
    expect(app.get(StoreApi).snapshot()).toEqual(initial);
    expect(app.get(StoreApi).versions()).toEqual(versions);
    await request(app.getHttpServer()).get('/api/store/versions').expect('x-shloop-store-durable', '1');
  });
});
