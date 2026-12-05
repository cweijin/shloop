import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../lib/api';
import { questionList } from '../lib/buyer-questions';
import { fixtures } from '@contracts/fixture-data';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it('lists every recorded message once, including questions beyond the first three examples', async () => {
  vi.stubEnv('NEXT_PUBLIC_FIXTURES', '0');
  const messages = fixtures.messages.slice(0, 5);
  const rows = messages.map((message) => ({
    message,
    tags: ['product_name_misleading', 'bundle_swap'].map((topic) => ({ productId: 'top', topic })),
  }));
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(rows)));
  const { groups, examplesOnly } = await api.buyerQuestions();
  expect(examplesOnly).toBe(false);
  expect(groups[0].count).toBe(new Set(messages.map((m) => m.customerId)).size);
  const questions = questionList(groups);
  expect(questions).toHaveLength(5);
  expect(questions[0].groups).toHaveLength(2);
  expect(questions.map((q) => q.id)).toContain(messages[4].id);
});

it('labels the examples returned by servers that only expose topic summaries', async () => {
  vi.stubEnv('NEXT_PUBLIC_FIXTURES', '0');
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(Response.json(fixtures.topics)),
  );
  const feed = await api.buyerQuestions();
  expect(feed.examplesOnly).toBe(true);
  expect(questionList(feed.groups)).toHaveLength(fixtures.topics.flatMap((group) => group.examples).length);
});
