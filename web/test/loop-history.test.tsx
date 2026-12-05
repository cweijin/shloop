import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { fixtures } from '@contracts/fixture-data';
import AgenticLoop from '../components/agentic-loop';
import LoopHistory from '../components/loop-history';
import { api } from '../lib/api';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  localStorage.clear();
});

it('links from the loop to this month and shows older outcomes when the merchant changes months', async () => {
  vi.stubEnv('NEXT_PUBLIC_FIXTURES', '1');
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-05T04:00:00Z'));
  const live = render(<AgenticLoop />);
  expect(screen.getByRole('link', { name: 'View loop history' }).getAttribute('href')).toBe('/agentic-loop/history');
  live.unmount();
  render(<LoopHistory />);
  const filter = await screen.findByRole('combobox', { name: 'Month' });
  expect((filter as HTMLSelectElement).value).toBe('December 2026');
  const december = Array.from(screen.getByRole('list', { name: 'December 2026 loop attempts' }).children);
  expect(december.map((entry) => entry.querySelector('time')?.dateTime)).toEqual([
    '2026-12-03T02:00:00Z', '2026-12-02T02:00:00Z',
  ]);
  fireEvent.click(screen.getByText('Packable Down Jacket'));
  expect(december[0].querySelector('details')?.open).toBe(true);
  expect(screen.getByText('The catalog does not support a waterproof claim.')).toBeDefined();
  fireEvent.click(screen.getByText('Fleece-lined Leggings'));
  const leggings = within(december[1].querySelector('details')!);
  expect(leggings.getByText('Where can I find sizing?')).toBeDefined();
  expect(leggings.getByText('Check the garment measurements in the size guide before choosing a size.')).toBeDefined();

  fireEvent.change(filter, { target: { value: 'November 2026' } });
  const november = screen.getByRole('list', { name: 'November 2026 loop attempts' });
  expect(within(november).queryByText('Packable Down Jacket')).toBeNull();
  expect(within(november).getAllByText('Test running')).toHaveLength(1);
  const winner = within(november).getByText('Change promoted');
  fireEvent.click(winner);
  const details = within(winner.closest('details')!);
  expect(details.getByText(/Version B increased conversion/)).toBeDefined();
  expect(details.getByRole('link', { name: 'View A/B test' }).getAttribute('href')).toBe('/experiments/layer-duo');
});

it.each([
  { status: 'fail', buyers: 3, label: 'Blocked by rules', reason: 'The seller disallowed this claim.' },
  { status: 'needs_approval', buyers: 5, label: 'Approval required', reason: 'The seller must review this edit.' },
])('shows a recorded $status verdict and the original patch in connected history', async ({ status, buyers, label, reason }) => {
  vi.stubEnv('NEXT_PUBLIC_FIXTURES', '0');
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-05T04:00:00Z'));
  const { proposal, verdict } = fixtures.proposal;
  const recordedValue = 'Description recorded with the proposal';
  const currentValue = 'Description edited after the proposal';
  const endpoints = new Map<string, unknown>([
    ['/api/agent/proposals', [{
      proposal: {
        ...proposal, trigger: { ...proposal.trigger, customers: buyers },
        patches: [{ id: 'patch_text', type: 'update_content', productId: proposal.trigger.productId,
          payload: { field: 'description', value: recordedValue } }],
      },
      verdict: { ...verdict, status, violations: [reason] },
    }]],
    ['/api/experiments', []],
    ['/api/store', { ...fixtures.view, products: fixtures.view.products.map((p) => ({ ...p, description: currentValue })) }],
  ]);
  vi.stubGlobal('fetch', async (url: string) => {
    if (!endpoints.has(url)) return new Response(null, { status: 404 });
    return Response.json(endpoints.get(url));
  });
  render(<LoopHistory />);
  await screen.findByRole('combobox', { name: 'Month' });
  expect(screen.getByRole('status').textContent).toBe('1 attempt');
  const badge = screen.getByText(label, { selector: 'summary .badge' });
  fireEvent.click(badge);
  const row = badge.closest('details')!;
  expect(within(row).getByText(buyers + ' distinct buyers at the trigger')).toBeDefined();
  expect(within(row).getByText(reason)).toBeDefined();
  expect(within(row).getByText(recordedValue)).toBeDefined();
  expect(within(row).queryByText(currentValue)).toBeNull();
  expect(within(row).queryByRole('button')).toBeNull();
});

it('uses Malaysia month boundaries and keeps years distinct when the current month is empty', async () => {
  vi.stubEnv('NEXT_PUBLIC_FIXTURES', '0');
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2027-01-31T16:00:00Z'));
  const attempts = ['2026-12-31T16:00:00Z', '2026-12-31T15:59:59Z', '2025-12-31T17:00:00Z'].map(
    (createdAt, i) => ({
      ...fixtures.proposal,
      proposal: { ...fixtures.proposal.proposal, id: 'attempt_' + i, createdAt, attempt: 3 - i },
    }),
  );
  const endpoints = new Map<string, unknown>([
    ['/api/agent/proposals', attempts], ['/api/experiments', []], ['/api/store', fixtures.view],
  ]);
  vi.stubGlobal('fetch', async (url: string) => {
    if (url === '/api/agent/history') return new Response(null, { status: 404 });
    if (!endpoints.has(url)) throw new Error('Unexpected request ' + url);
    return Response.json(endpoints.get(url));
  });
  render(<LoopHistory />);
  const filter = await screen.findByRole('combobox', { name: 'Month' });
  expect(screen.getByText(/current session only/)).toBeDefined();
  expect(screen.getByText('No loop attempts were recorded in February 2027.')).toBeDefined();
  expect(within(filter).getAllByRole('option').map((option) => option.textContent)).toEqual([
    'February 2027', 'January 2027', 'December 2026', 'January 2026',
  ]);
  fireEvent.click(screen.getByRole('button', { name: 'View January 2027' }));
  expect(screen.getAllByRole('listitem')).toHaveLength(1);
  expect(screen.getByRole('listitem').querySelector('time')?.dateTime).toBe('2026-12-31T16:00:00Z');
  fireEvent.change(filter, { target: { value: 'January 2026' } });
  expect(screen.getByRole('listitem').querySelector('time')?.dateTime).toBe('2025-12-31T17:00:00Z');
});

it('keeps saved outcomes and pending attempts in their month when the live experiments are gone', async () => {
  vi.stubEnv('NEXT_PUBLIC_FIXTURES', '0');
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2027-01-02T12:00:00Z'));
  const proposal = { ...fixtures.proposal.proposal, createdAt: '2026-12-01T02:00:00Z' };
  const saved = {
    proposal, verdict: fixtures.proposal.verdict, baseVersion: 'v0', experimentId: 'exp_saved',
    lesson: {
      at: '2026-12-02T02:00:00Z',
      experimentId: 'exp_saved', decision: { outcome: 'hold', reasons: ['The two versions performed similarly.'] },
      comparison: fixtures.comparison, controlVersionId: 'v1', target: 20, finished: { A: 20, B: 20 },
    },
  };
  const pending = {
    ...saved, proposal: { ...proposal, id: 'next_attempt' }, experimentId: 'exp_pending', lesson: undefined,
  };
  vi.stubGlobal('fetch', async (url: string) => {
    if (url === '/api/agent/history') return Response.json([saved, pending]);
    if (url === '/api/experiments') return Response.json([]);
    if (url === '/api/store') return Response.json(fixtures.view);
    if (url === '/api/experiments/exp_saved') return new Response(null, { status: 404 });
    throw new Error('Unexpected request ' + url);
  });
  render(<LoopHistory />);
  fireEvent.click(await screen.findByRole('button', { name: 'View December 2026' }));
  expect(screen.getAllByRole('listitem')).toHaveLength(2);
  expect(screen.getByText('Awaiting recorded outcome')).toBeDefined();
  fireEvent.click(screen.getByText('No clear winner'));
  expect(screen.getByText('The two versions performed similarly.')).toBeDefined();
  expect(screen.getByRole('link', { name: 'View A/B test' }).getAttribute('href')).toBe('/experiments/exp_saved');
  await expect(api.experiment('exp_saved')).resolves.toMatchObject({
    id: 'exp_saved', status: 'held', decision: saved.lesson.decision,
    controlVersionId: 'v1', targetPerArm: 20, result: { metric: fixtures.comparison.metric },
  });
});
