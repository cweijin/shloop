import { afterEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import AllQuestions from '../components/all-questions';
import { api } from '../lib/api';
import { questionList } from '../lib/buyer-questions';
import { questions } from '../lib/format';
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
  expect(questions(groups)).toBe(5);
  expect(groups.map((group) => questions([group]))).toEqual([5, 5]);
  const list = questionList(groups);
  expect(list).toHaveLength(5);
  expect(list[0].groups).toHaveLength(2);
  expect(list.map((q) => q.id)).toContain(messages[4].id);
});

it('keeps acknowledgments searchable and counts them as messages', async () => {
  vi.stubEnv('NEXT_PUBLIC_FIXTURES', '0');
  const acknowledgment = { ...fixtures.messages[1], text: 'Thanks, got the socks!' };
  const observations = [
    { message: fixtures.messages[0], tags: [] },
    { message: acknowledgment, tags: [{ productId: acknowledgment.productId, topic: 'none' }] },
  ];
  vi.stubGlobal('fetch', vi.fn(async (url) =>
    Response.json(url === '/api/store' ? fixtures.view : observations),
  ));
  render(<AllQuestions />);
  await screen.findByText('2 messages');
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'got the socks' } });
  expect(screen.getByRole('status').textContent).toBe('1 message');
  expect(screen.getByRole('listitem').textContent).toContain(acknowledgment.text);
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
  const exampleCount = fixtures.topics.flatMap((group) => group.examples).length;
  expect(questions(feed.groups)).toBe(exampleCount);
  expect(questionList(feed.groups)).toHaveLength(exampleCount);
});

it('pages buyer-only questions through the final exclusive cursor', async () => {
  vi.stubEnv('NEXT_PUBLIC_FIXTURES', '0');
  const rows = Array.from({ length: 201 }, (_, i) => ({ message: { ...fixtures.messages[0], id: 'buyer/' + i }, tags: [] }));
  const fetch = vi.fn(async (url: string) => Response.json(
    url === '/api/agent/questions?source=buyers' ? rows.slice(0, 200) : rows.slice(200)));
  vi.stubGlobal('fetch', fetch);
  expect(questionList((await api.buyerQuestions()).groups)).toHaveLength(201);
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([
    '/api/agent/questions?source=buyers', '/api/agent/questions?source=buyers&after=buyer%2F199',
  ]);
});
