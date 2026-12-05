import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { fixtures } from '@contracts/fixture-data';
import { Experiments } from '../components/experiments';
import { loopProgress } from '../lib/agentic-loop';
import { api } from '../lib/api';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it('preserves queued and evaluating API states in the current tests and loop progress', async () => {
  vi.stubEnv('NEXT_PUBLIC_FIXTURES', '0');
  const rows = ['queued', 'evaluating', 'held'].map(status => ({
    ...fixtures.experiments[0], id: 'test_' + status, status,
  }));
  const responses = new Map<string, unknown>([
    ['/api/experiments', rows], ['/api/store', fixtures.view], ['/api/experiments/test_queued', rows[0]],
  ]);
  const fetch = vi.fn(async (url: string) => {
    if (!responses.has(url)) throw new Error('Unexpected request: ' + url);
    return Response.json(responses.get(url));
  });
  vi.stubGlobal('fetch', fetch);
  render(<Experiments />);
  const current = (await screen.findByRole('heading', { name: 'Current tests' })).closest('section')!;
  expect(within(current).getByText('Queued')).toBeDefined();
  expect(within(current).getByText('Evaluating')).toBeDefined();
  const past = screen.getByRole('heading', { name: 'Past tests' }).closest('section')!;
  expect(within(past).getAllByRole('link')).toHaveLength(1);
  expect(within(past).getByText('No clear winner · A kept')).toBeDefined();

  const tests = await api.experiments();
  expect(tests.map(test => loopProgress({ id: test.id, product: 'hat', test }))).toMatchObject([
    { completed: 4, label: 'Test queued' }, { completed: 4, label: 'Evaluating results' }, { completed: 6 },
  ]);
  await expect(api.experiment('test_queued')).resolves.toMatchObject({ status: 'queued' });
});
