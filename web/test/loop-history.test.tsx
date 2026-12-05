import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { fixtures } from '@contracts/fixture-data';
import AgenticLoop from '../components/agentic-loop';
import { ExperimentDetail } from '../components/experiments';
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
    controlVersionId: 'v1', finished: { A: 20, B: 20 }, result: { metric: fixtures.comparison.metric },
  });
});

it('opens the saved first evaluation from pending history after the live test disappears', async () => {
  vi.stubEnv('NEXT_PUBLIC_FIXTURES', '0');
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-05T04:00:00Z'));
  const id = 'exp_restarted';
  const reason = 'Collect a second cohort before deciding.';
  const evaluation = {
    experimentId: id, look: 1, alpha: 0.025, final: false, comparison: fixtures.comparison,
    decision: { outcome: 'hold', reasons: [reason] },
  };
  const previousRun = {
    ...evaluation, experimentId: 'exp_previous', decision: { outcome: 'hold', reasons: ['Earlier run.'] },
  };
  const row = { ...fixtures.proposal, baseVersion: 'v0', experimentId: id, evaluations: [previousRun, evaluation] };
  let live = true;
  vi.stubGlobal('fetch', async (url: string) => {
    if (url === '/api/agent/history') return Response.json([row]);
    if (url === '/api/experiments') return Response.json(live ? [{ ...fixtures.experiments[0], id, status: 'running' }] : []);
    if (url === '/api/store') return Response.json(fixtures.view);
    if (url === '/api/experiments/' + id || url === '/api/experiments/exp_previous') return new Response(null, { status: 404 });
    throw new Error('Unexpected request ' + url);
  });
  await expect(api.loopHistory()).resolves.toMatchObject({ attempts: [{ test: { id, status: 'running' } }] });
  live = false;
  const history = render(<LoopHistory />);
  fireEvent.click(await screen.findByText('Awaiting recorded outcome'));
  expect(screen.getByText(reason)).toBeDefined();
  const link = screen.getByRole('link', { name: 'View A/B test' });
  expect(link.getAttribute('href')).toBe('/experiments/' + id);
  history.unmount();

  render(<ExperimentDetail id={id} />);
  expect(await screen.findByText('Evaluation 1 · hold')).toBeDefined();
  expect(screen.getByText('Awaiting recorded outcome')).toBeDefined();
  expect(screen.getByText('100.0% vs 0.0%')).toBeDefined();
  expect(screen.getByText(reason, { exact: false })).toBeDefined();
  expect(screen.getByRole('link', { name: /Loop history/ }).getAttribute('href')).toBe('/agentic-loop/history');
  expect(screen.queryByText(/Decision recorded|No clear winner/)).toBeNull();
  await expect(api.experiment('exp_previous')).resolves.toMatchObject({
    id: 'exp_previous', decision: previousRun.decision,
  });
  row.evaluations.push({ ...evaluation, look: 2, final: true,
    decision: { outcome: 'hold', reasons: ['Still no clear winner.'] } });
  await expect(api.experiment(id)).resolves.toMatchObject({
    status: 'awaiting_outcome', savedLook: 2, decision: { reasons: ['Still no clear winner.'] },
  });
});

it('shows the recorded shopper counts and reason for a second-look clarity demotion', async () => {
  vi.stubEnv('NEXT_PUBLIC_FIXTURES', '0');
  const id = 'exp_clarity';
  const reason = 'More shoppers asked questions about version B.';
  const arm = { sessions: 40, buyers: 10, cvr: 0.25, revenue: 800 };
  const comparison = {
    ...fixtures.comparison,
    a: { ...arm, arm: 'A', askers: 10, questionRate: 0.25 },
    b: { ...arm, arm: 'B', askers: 20, questionRate: 0.5 },
    lift: 1, pValue: 0.02,
  };
  const lesson = {
    experimentId: id, at: '2026-12-02T02:00:00Z', comparison, target: 20, finished: { A: 42, B: 40 },
    decision: { outcome: 'demote', reasons: [reason] },
  };
  const firstLook = { experimentId: id, look: 1, alpha: 0.025, final: false, comparison: fixtures.comparison,
    decision: { outcome: 'hold', reasons: ['Collect a second cohort.'] } };
  vi.stubGlobal('fetch', async (url: string) => {
    if (url === '/api/experiments/' + id) return new Response(null, { status: 404 });
    if (url === '/api/agent/history') return Response.json([{
      ...fixtures.proposal, baseVersion: 'v0', experimentId: id, evaluations: [firstLook], lesson,
    }]);
    if (url === '/api/store') return Response.json(fixtures.view);
    throw new Error('Unexpected request ' + url);
  });
  render(<ExperimentDetail id={id} />);
  expect(await screen.findByText('Original kept')).toBeDefined();
  expect(screen.getByText('Finished shoppers · A 42 · B 40')).toBeDefined();
  expect(screen.getByText('25.0% vs 50.0%')).toBeDefined();
  expect(screen.getByText(reason, { exact: false })).toBeDefined();
  expect(screen.queryByRole('progressbar')).toBeNull();
  expect(screen.queryByText(/B sold less|Awaiting recorded outcome/)).toBeNull();
});
