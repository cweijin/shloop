import 'reflect-metadata';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { LlmService } from '../common/llm.service.js';
import { EXPERIMENT_STATUSES, type ExperimentStatus } from '../contracts/experiment.js';
import { AbtestController } from './abtest.controller.js';
import { AbtestService } from './abtest.service.js';
import { PageAnswersController } from './page-answers.controller.js';
import { PageAnswersService } from './page-answers.service.js';

it('exposes the answer and counts over HTTP and keeps provider failures out of the response', async () => {
  const json = vi.fn().mockRejectedValueOnce(new Error('private text')).mockResolvedValue({ answered: false, quote: null });
  const stopped = new Set<string>();
  const get = (id: string) => {
    if (id !== 'exp_1' && id !== 'exp_2') throw new NotFoundException();
    return stopped.has(id) ? { id, status: 'held',
      modelFailure: { status: 'model_failed', stage: 'page_judgment', errorClass: 'provider_error' } } : { id, status: 'running' };
  };
  const judgingFor = (id: string) => {
    get(id);
    if (stopped.has(id)) throw new ConflictException();
    return { id, stop: () => stopped.add(id) };
  };
  const module = await Test.createTestingModule({ controllers: [PageAnswersController, AbtestController], providers: [
    PageAnswersService, { provide: LlmService, useValue: { mode: 'required', enabled: true, agentRoutes: true, json } },
    { provide: AbtestService, useValue: { get, judgingFor, list: () => [get('exp_1'), get('exp_2')] } },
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
    expect(failed.body).toEqual({ status: 'model_failed', stage: 'page_judgment', errorClass: 'provider_error', message: 'Page judgment failed' });
    await api.post(endpoint).send(page).expect(409);
    await api.post(endpoint).send({ ...page, experimentId: 'exp_2' }).expect(200,
      { answered: false, by: 'codex_astra', engine: 'astra', quote: null });
    await api.get('/api/experiments/exp_2/page-answers').expect(200, { astra: 1, generic: 0, keyword: 0, failed: 0 });
    await api.get('/api/experiments/exp_1/page-answers').expect(200, { astra: 0, generic: 0, keyword: 0, failed: 1 });
    const trials = (await api.get('/api/experiments').expect(200)).body;
    for (const trial of trials as { status: ExperimentStatus }[]) expect(EXPERIMENT_STATUSES).toContain(trial.status);
    expect(trials).toMatchObject([
      { id: 'exp_1', status: 'model_failed', judging: { astra: 0, keywords: 0, failures: 1 } },
      { id: 'exp_2', status: 'running', judging: { astra: 1, keywords: 0, failures: 0 } },
    ]);
    await api.get('/api/experiments/exp_1').expect(200, trials[0]);
    await api.get('/api/experiments/missing/page-answers').expect(404);
  } finally { await app.close(); }
});
