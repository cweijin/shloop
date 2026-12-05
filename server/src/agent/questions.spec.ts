import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AppModule } from '../app.module.js';
import { LlmService } from '../common/llm.service.js';
import type { Message, TagResult } from '../contracts/index.js';
import { AgentMemory } from './agent-memory.js';

let app: INestApplication;
let directory: string;
const json = vi.fn();
const path = '/api/agent/questions';
const get = (query = '') => request(app.getHttpServer()).get(path + query);

async function start() {
  const module = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(LlmService).useValue({ enabled: true, json }).compile();
  app = module.createNestApplication();
  app.setGlobalPrefix('api');
  await app.init();
}

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'shloop-questions-'));
  vi.stubEnv('SHLOOP_STATE_DIR', directory);
  vi.stubEnv('SHLOOP_PACK', 'winter');
  json.mockReset();
});
afterEach(async () => {
  await app?.close();
  vi.unstubAllEnvs();
  rmSync(directory, { recursive: true, force: true });
});

function buyer(id: string): Message {
  return { id, customerId: 'buyer_' + id, enquiryId: 'enquiry_' + id, productId: null, text: 'Thanks!',
    at: '2026-12-01T00:00:00Z' };
}

it('reads live and restored messages once in journal order with exclusive cursors across sources', async () => {
  await start();
  const journal = join(directory, 'agent', 'kabus.jsonl');
  expect((await get().expect(200)).body).toEqual([]);
  expect(existsSync(journal)).toBe(false);
  const messages = [buyer('z'), { ...buyer('d'), experimentId: 'trial', arm: 'A' },
    { ...buyer('c'), experimentId: null, arm: null, at: '2025-01-01T00:00:00Z' },
    { ...buyer('a'), experimentId: 'trial', arm: 'B' }];
  json.mockResolvedValue({ topic: 'none', confidence: 0.99, productId: null });
  const post = () => request(app.getHttpServer()).post('/api/agent/messages').send(messages).expect(201);
  await post();
  await post();
  json.mockClear();
  const expected = (await get().expect(200)).body;
  const ordered = [messages[2], messages[0], messages[1], messages[3]];
  expect(expected).toMatchObject(ordered.map(message => ({ message, tags: [{ messageId: message.id,
    customerId: message.customerId, topic: 'none', productId: null, confidence: expect.any(Number) }] })));
  const saved = readFileSync(journal);
  const modified = statSync(journal, { bigint: true }).mtimeNs;
  for (const run of ['live', 'restored']) {
    if (run === 'restored') { await app.close(); await start(); }
    expect((await get().expect(200)).body).toEqual(expected);
    expect((await get('?source=buyers').expect(200)).body).toEqual([expected[0], expected[1]]);
    expect((await get('?source=tests&after=z&limit=1').expect(200)).body).toEqual([expected[2]]);
    expect((await get('?source=tests&after=d').expect(200)).body).toEqual([expected[3]]);
    expect((await get('?source=buyers&after=d').expect(200)).body).toEqual([]);
    expect((await get('?source=all&after=a').expect(200)).body).toEqual([]);
  }
  expect(json).not.toHaveBeenCalled();
  expect(readFileSync(journal)).toEqual(saved);
  expect(statSync(journal, { bigint: true }).mtimeNs).toBe(modified);
});

it('honors the default and maximum page sizes and preserves every tag in historical records', async () => {
  const observations = Array.from({ length: 1001 }, (_, i) => {
    const message = buyer('m' + i);
    const tag: TagResult = { messageId: message.id, customerId: message.customerId, productId: null, topic: 'none', confidence: 1 };
    return { message, tags: i === 0 ? [tag, { ...tag, topic: 'policy_misleading' as const }] : [] };
  });
  new AgentMemory('kabus', 5, directory).record({ type: 'messages', observations });
  await start();
  expect((await get().expect(200)).body).toEqual(observations.slice(0, 200));
  expect((await get('?limit=1000').expect(200)).body).toEqual(observations.slice(0, 1000));
  expect((await get('?limit=1000&after=m999').expect(200)).body).toEqual(observations.slice(1000));
  expect(json).not.toHaveBeenCalled();
});

it('rejects invalid sources, limits, cursors, repeated parameters and unsupported parameters', async () => {
  await start();
  for (const query of ['source=', 'source=other', 'source=buyers&source=tests', 'limit=', 'limit=0',
    'limit=1001', 'limit=-1', 'limit=1.5', 'limit=1e2', 'limit=1&limit=2', 'after=',
    'after=%20', 'after=missing', 'after=x&after=y', 'topic=none']) {
    await get('?' + query).expect(400);
  }
  expect(json).not.toHaveBeenCalled();
});
