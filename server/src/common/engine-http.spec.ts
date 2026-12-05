import 'reflect-metadata';
import { Body, Controller, Post } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { EventEmitterModule } from '@nestjs/event-emitter';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { CommonModule } from './common.module.js';

@Controller('probe')
class PayloadProbe {
  @Post()
  length(@Body() payload: { text: string }) { return { length: payload.text.length }; }
}

it('serves diagnostics and accepts JSON up to 5 MiB through the production bootstrap', async () => {
  vi.stubEnv('SHLOOP_MODEL_MODE', 'off');
  const module = await Test.createTestingModule({ imports: [EventEmitterModule.forRoot(), CommonModule], controllers: [PayloadProbe] }).compile();
  const app = module.createNestApplication<NestExpressApplication>();
  try {
    // Exercise main's middleware order on a real app, using an ephemeral supertest listener.
    vi.spyOn(NestFactory, 'create').mockResolvedValue(app);
    vi.spyOn(app, 'listen').mockImplementation(async () => { await app.init(); return app.getHttpServer(); });
    await import('../main.js');
    const http = app.getHttpServer();
    const { body } = await request(http).get('/api/llm/diagnostics').expect(200);
    expect(body.preflight.mode).toBe('off');
    expect(body.routes.decisions).toMatchObject({ calls: 0, model: 'gpt-6-luna' });
    const models = await request(http).get('/api/system/models').expect(200);
    expect(models.body).toMatchObject({ mode: 'off', decisions: { ok: false }, astra: { ok: false, cliVersion: null } });
    const counts = await request(http).get('/api/system/models/counters').expect(200);
    expect(counts.body).toMatchObject({ decisions: { calls: 0, retries: 0 }, astra: { calls: 0, failures: 0 } });
    const value = 'a'.repeat(5 * 1024 * 1024 - Buffer.byteLength(JSON.stringify({ text: '' })));
    await request(http).post('/api/probe').send({ text: value }).expect(201, { length: value.length });
    await request(http).post('/api/probe').send({ text: value + 'a' }).expect(413);
  } finally {
    await app.close();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  }
});
