import 'reflect-metadata';
import { NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { LlmService } from '../common/llm.service.js';
import { AbtestService } from './abtest.service.js';
import { PageAnswersController } from './page-answers.controller.js';
import { PageAnswersService } from './page-answers.service.js';

it('exposes the answer and counts over HTTP and keeps provider failures out of the response', async () => {
  const json = vi.fn().mockRejectedValueOnce(new Error('private text')).mockResolvedValue({ answered: false, quote: null });
  const module = await Test.createTestingModule({ controllers: [PageAnswersController], providers: [
    PageAnswersService, { provide: LlmService, useValue: { mode: 'required', enabled: true, agentRoutes: true, json } },
    { provide: AbtestService, useValue: { get: (id: string) => { if (id !== 'exp_1') throw new NotFoundException(); } } },
  ] }).compile();
  const app = module.createNestApplication({ logger: false });
  try {
    app.setGlobalPrefix('api');
    await app.init();
    const api = request(app.getHttpServer());
    const endpoint = '/api/experiments/page-answers';
    const page = { experimentId: 'exp_1', name: 'Top', description: '', need: 'care' };
    await api.post(endpoint).send({ ...page, experimentId: 'missing' }).expect(404);
    await api.post(endpoint).send({ ...page, experimentId: [] }).expect(400);
    const failed = await api.post(endpoint).send(page).expect(503);
    expect(failed.body.message).toBe('Page judgment failed');
    await api.post(endpoint).send(page).expect(200, { answered: false, engine: 'astra' });
    await api.get('/api/experiments/exp_1/page-answers').expect(200, { astra: 1, generic: 0, keyword: 0, failed: 1 });
    await api.get('/api/experiments/missing/page-answers').expect(404);
  } finally { await app.close(); }
});
