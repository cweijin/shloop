import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fixtures } from '@contracts/fixture-data';
import AgenticLoop from '../components/agentic-loop';
import Events from '../components/events';
import { selectSource } from '../lib/source';

beforeEach(() => {
  localStorage.clear();
  vi.stubEnv('NEXT_PUBLIC_FIXTURES', '0');
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const tick = (ms = 1000) => act(() => vi.advanceTimersByTimeAsync(ms));

it('renders new shop events and counts while preserving the selected filter', async () => {
  const first = fixtures.events.find((event) => event.type === 'buy')!;
  const events = [first];
  vi.stubGlobal('fetch', vi.fn(async () => Response.json(events)));
  render(<Events />);
  await tick(0);
  const filter = screen.getByRole('combobox', { name: 'Filter event type' });
  fireEvent.change(filter, { target: { value: 'buy' } });

  events.push({ ...first, id: 'next', sessionId: 'another_buyer' }, fixtures.events[0]);
  await tick();
  expect((filter as HTMLSelectElement).value).toBe('buy');
  const rows = within(screen.getByRole('table')).getAllByRole('row');
  expect(rows).toHaveLength(3);
  expect(within(rows[1]).getByText('another_buyer')).toBeDefined();
  const total = screen.getByText('Events', { selector: '.event-metrics span' });
  expect(total.previousElementSibling?.textContent).toBe('3');
});

it('follows a chosen topic into its test and renders the decision as API snapshots change', async () => {
  const topics = fixtures.topics.map((row) => ({ ...row, customers: 1 }));
  const snapshots: Record<string, unknown> = {
    '/api/store': fixtures.view,
    '/api/agent/topics': topics,
    '/api/agent/proposals': [],
    '/api/experiments': [],
  };
  vi.stubGlobal('fetch', vi.fn(async (path: string) => Response.json(snapshots[path])));
  render(<AgenticLoop />);
  await tick(0);
  const picker = screen.getByRole('combobox', { name: 'Choose a loop' });
  fireEvent.change(picker, { target: { value: 'topic:thermal_top-product_description_misleading' } });
  expect(screen.getByText('Gathering questions')).toBeDefined();

  topics[0].customers = 5;
  await tick();
  expect(screen.getByText('Threshold reached')).toBeDefined();
  const experiment = fixtures.experiments[0];
  const running = {
    ...experiment, status: 'running', decision: null, comparison: null, finished: { A: 1, B: 2 },
  };
  snapshots['/api/agent/proposals'] = [fixtures.proposal];
  snapshots['/api/experiments'] = [running];
  await tick();
  expect(screen.getByText('Test running')).toBeDefined();
  expect(screen.getByText('2 / 4')).toBeDefined();

  fireEvent.click(screen.getByRole('button', { name: 'Propose, Complete' }));
  topics[0].customers = 1;
  snapshots['/api/experiments'] = [{
    ...experiment, status: 'demoted', decision: { outcome: 'demote', reasons: [] },
  }];
  await tick();
  expect(screen.getByText('Original kept')).toBeDefined();
  expect(screen.getByRole('heading', { name: 'Propose' })).toBeDefined();
  expect(screen.getByLabelText('5 of 5 steps complete')).toBeDefined();
});

it('keeps the last events during a slow read or error and catches up when the tab returns', async () => {
  const first = fixtures.events[0];
  let finish!: (response: Response) => void;
  const read = vi.fn()
    .mockResolvedValueOnce(Response.json([first]))
    .mockImplementationOnce(() => new Promise<Response>((resolve) => { finish = resolve; }))
    .mockImplementation(async () => Response.json([first, { ...first, id: 'next', sessionId: 'caught_up' }]));
  vi.stubGlobal('fetch', read);
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  const view = render(<Events />);
  await tick(5000);
  expect(read).toHaveBeenCalledTimes(2);
  expect(screen.getByText(first.sessionId)).toBeDefined();
  await act(async () => finish(new Response(null, { status: 503 })));
  expect(screen.getByRole('alert').textContent).toContain('503');
  expect(screen.getByText(first.sessionId)).toBeDefined();

  hidden.mockReturnValue(true);
  fireEvent(document, new Event('visibilitychange'));
  await tick(3000);
  expect(read).toHaveBeenCalledTimes(2);
  hidden.mockReturnValue(false);
  fireEvent(document, new Event('visibilitychange'));
  await tick(0);
  expect(screen.getByText('caught_up')).toBeDefined();
  expect(screen.queryByRole('alert')).toBeNull();
  view.unmount();
  await tick(5000);
  expect(read).toHaveBeenCalledTimes(3);
});

it('ignores an old API response after switching to demo data and stops network polling', async () => {
  let finish!: (response: Response) => void;
  const read = vi.fn(() => new Promise<Response>((resolve) => { finish = resolve; }));
  vi.stubGlobal('fetch', read);
  render(<Events />);
  await act(async () => selectSource('demo'));
  await act(() => vi.dynamicImportSettled());
  await act(async () => finish(Response.json([{ ...fixtures.events[0], sessionId: 'stale_api_event' }])));
  await tick(5000);
  expect(screen.getByText(/Sample shop events/)).toBeDefined();
  expect(screen.queryByText('stale_api_event')).toBeNull();
  expect(read).toHaveBeenCalledTimes(1);
});
