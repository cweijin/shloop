import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { sendTraffic } from '../../scripts/simulation/runner.js';
import { ShopClient } from '../../scripts/simulation/shop-client.js';
import { AppModule } from '../app.module.js';
import { LlmService } from '../common/llm.service.js';
import { fixtures } from '../contracts/fixture-data.js';
import { StoreApi, type Experiment, type ShopEvent } from '../contracts/index.js';
import { AbtestService } from './abtest.service.js';
import { PageAnswersService } from './page-answers.service.js';

it.each([
  { seed: 1, positiveModel: false }, { seed: 42, positiveModel: false }, { seed: 71, positiveModel: false },
  { seed: 1, positiveModel: true },
])('counts Head-to-Toe inclusion questions in the matched clarity comparison (seed $seed, positive model $positiveModel)', async ({ seed, positiveModel }) => {
  const dir = mkdtempSync(join(tmpdir(), 'shloop-set-contents-'));
  vi.stubEnv('SHLOOP_STATE_DIR', dir);
  vi.stubEnv('SHLOOP_PACK', 'winter_demo');
  vi.stubEnv('SHLOOP_BUYERS_PER_ARM', '200');
  // An overconfident model quotes the ambiguous title in arm A. The catalog check must still preserve those questions.
  const json = vi.fn(async (_prompt: string, input: string) => ({ answered: true, quote: JSON.parse(input).name }));
  const module = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(LlmService).useValue({ enabled: positiveModel, agentRoutes: positiveModel, json }).compile();
  const app = module.createNestApplication({ logger: false });
  try {
    app.setGlobalPrefix('api');
    await app.listen(0, '127.0.0.1');
    const client = new ShopClient(await app.getUrl());
    const products = app.get(StoreApi).snapshot().products;
    const set = products.find(p => p.facts.sku === 'B04')!;
    const components = set.bundle!.items.map(c => c.quantity + ' × ' + products.find(p => p.id === c.productId)!.name);
    const { id } = app.get(AbtestService).create({ ...fixtures.proposal.proposal, patches: [{
      type: 'update_content', id: 'clarify_set', productId: set.id,
      payload: { field: 'name', value: set.name + ' — ' + components.join(' + ') },
    }] });
    const counts = await sendTraffic(client, { buyers: 200, batch: 40, product: set.id, twins: true, seed });
    expect(counts.visits).toBe(400);
    const result = await client.request<Experiment>('/experiments/' + id);
    const events = await client.request<ShopEvent[]>('/experiments/' + id + '/events');
    const contents = events.filter(e => e.type === 'ask' && e.reason === 'unclear:set_contents');
    expect(contents.length).toBeGreaterThan(0);
    expect(contents.every(e => e.arm === 'A')).toBe(true);
    const measure = result.comparison!;
    expect(measure.primary).toMatchObject({ method: 'exact_mcnemar', pairs: 200 });
    expect(measure.a.askers - measure.b.askers).toBe(new Set(contents.map(e => e.pairId)).size);
    expect(result.decision?.outcome).toBe('promote');
    if (positiveModel) {
      const judgments = json.mock.calls.map(([, input]) => JSON.parse(input));
      expect(judgments.some(j => j.name === set.name && /included|sold separately/i.test(j.question))).toBe(true);
      expect(judgments.every(j => !('contents' in j))).toBe(true);
      const questions = new Set(judgments.filter(j => j.name === set.name).map(j => j.question));
      expect(contents.every(e => questions.has(e.text))).toBe(true);
    }
  } finally {
    await app.close();
    vi.unstubAllEnvs();
    rmSync(dir, { recursive: true, force: true });
  }
});

it('checks a set-contents quote against the actual contents before accepting a hosted affirmative', async () => {
  const json = vi.fn();
  const pages = new PageAnswersService({ enabled: true, agentRoutes: true, mode: 'required', json });
  const contents = [{ name: 'Knit Beanie', quantity: 1 }, { name: 'Gloves', quantity: 2 }];
  const need = { kind: 'set_contents' as const, item: 'Knit Beanie', contents };
  const title = 'Winter Set — 1 × Knit Beanie + 2 × Gloves';
  json.mockResolvedValue({ answered: true, quote: '1 × Knit Beanie' });
  await expect(pages.judgment(title, '', need, 'set')).resolves.toMatchObject({ by: 'codex_astra', quote: '1 × Knit Beanie' });
  // The same incomplete quote cannot prove a jacket is absent, even though the full page does.
  await expect(pages.judgment(title, '', { ...need, item: 'Jacket' }, 'set')).rejects.toMatchObject({ errorClass: 'invalid_response' });
  await expect(pages.judgment(title, 'Knit Beanie sold separately.', need, 'set')).rejects.toMatchObject({ errorClass: 'invalid_response' });
  expect(pages.judging('set')).toEqual({ astra: 1, keywords: 0, failures: 2 });
});
