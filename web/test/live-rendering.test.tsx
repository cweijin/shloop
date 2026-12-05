import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fixtures } from '@contracts/fixture-data';
import AgenticLoop from '../components/agentic-loop';
import { api } from '../lib/api';
import { storeView } from '../lib/contract-views';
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

function renderEvents() {
  vi.spyOn(api, 'experiments').mockResolvedValue([]);
  vi.spyOn(api, 'store').mockResolvedValue(storeView(fixtures.view));
  return render(<Events />);
}

function metric(label: string) {
  return screen.getByText(label, { selector: '.event-metrics span' }).previousElementSibling?.textContent;
}

it('renders new shop events and counts while preserving the selected filter', async () => {
  const first = fixtures.events.find((event) => event.type === 'buy')!;
  const arrivals = [{ ...first, id: 'next', sessionId: 'another_buyer' }, fixtures.events[0]];
  const read = vi.fn()
    .mockResolvedValueOnce(Response.json([first]))
    .mockResolvedValueOnce(Response.json(arrivals))
    .mockImplementation(async () => Response.json([]));
  vi.stubGlobal('fetch', read);
  renderEvents();
  await tick(0);
  const filter = screen.getByRole('combobox', { name: 'Filter event type' });
  fireEvent.change(filter, { target: { value: 'buy' } });

  await tick();
  await tick();
  expect(read.mock.calls.map(([path]) => path)).toEqual([
    '/api/tracking/events',
    '/api/tracking/events/changes?limit=100&after=' + first.id,
    '/api/tracking/events/changes?limit=100&after=' + arrivals[1].id,
  ]);
  expect((filter as HTMLSelectElement).value).toBe('buy');
  const rows = within(screen.getByRole('table')).getAllByRole('row');
  expect(rows).toHaveLength(3);
  expect(within(rows[1]).getByText('another_buyer')).toBeDefined();
  expect(metric('Events')).toBe('3');
  expect(metric('Shopper sessions')).toBe('2');
  expect(metric('Purchase')).toBe('2');
});

it('pages from an empty log and keeps expanded rows ordered when an older event arrives late', async () => {
  const first = fixtures.events[0];
  const batch = Array.from({ length: 100 }, (_, index) => ({
    ...first, id: 'event_' + index, sessionId: 'shopper_' + index,
  }));
  const late = { ...first, id: 'late', sessionId: 'late_shopper', at: '2026-11-30T00:00:00Z' };
  const read = vi.fn()
    .mockResolvedValueOnce(Response.json([]))
    .mockResolvedValueOnce(Response.json(batch))
    .mockResolvedValueOnce(Response.json([late]));
  vi.stubGlobal('fetch', read);
  renderEvents();
  await tick(0);
  await tick();
  const rows = () => within(screen.getByRole('table')).getAllByRole('row').slice(1);
  expect(rows()).toHaveLength(30);
  fireEvent.click(screen.getByRole('button', { name: 'Show more events' }));
  expect(rows()).toHaveLength(60);
  expect(within(rows()[0]).getByText('shopper_99')).toBeDefined();
  expect(within(rows()[59]).getByText('shopper_40')).toBeDefined();
  expect(metric('Events')).toBe('101');
  fireEvent.click(screen.getByRole('button', { name: 'Show more events' }));
  fireEvent.click(screen.getByRole('button', { name: 'Show more events' }));
  expect(within(rows().at(-1)!).getByText('late_shopper')).toBeDefined();
  expect(read.mock.calls.map(([path]) => path)).toEqual([
    '/api/tracking/events', '/api/tracking/events/changes?limit=100',
    '/api/tracking/events/changes?limit=100&after=event_99',
  ]);
});

it('drains full pages on tab return, then waits one second after reaching the end', async () => {
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  const backlog = Array.from({ length: 1000 }, (_, i) => ({
    ...fixtures.events[0], id: 'event_' + i, sessionId: 'shopper_' + i,
  }));
  const read = vi.fn(async (path: string) => {
    if (path === '/api/tracking/events') return Response.json([]);
    const query = new URL(path, 'http://localhost').searchParams;
    const after = query.get('after');
    const start = after ? backlog.findIndex((event) => event.id === after) + 1 : 0;
    return Response.json(backlog.slice(start, start + Number(query.get('limit'))));
  });
  vi.stubGlobal('fetch', read);
  renderEvents();
  await tick(0);
  hidden.mockReturnValue(true);
  fireEvent(document, new Event('visibilitychange'));
  await tick(3000);
  expect(read).toHaveBeenCalledTimes(1);

  hidden.mockReturnValue(false);
  fireEvent(document, new Event('visibilitychange'));
  await tick(0);
  expect(metric('Events')).toBe('1,000');
  expect(screen.getByText('shopper_999')).toBeDefined();
  expect(read).toHaveBeenCalledTimes(12); // snapshot, ten full pages, then an empty page
  await tick(999);
  expect(read).toHaveBeenCalledTimes(12);
  await tick(1);
  expect(read).toHaveBeenCalledTimes(13);
});

it('replaces counts and rows when tracking reports that the saved cursor has expired', async () => {
  const old = fixtures.events[0];
  const fresh = { ...old, id: 'new_log', sessionId: 'new_session' };
  const read = vi.fn()
    .mockResolvedValueOnce(Response.json([old]))
    .mockResolvedValueOnce(new Response(null, { status: 410 }))
    .mockResolvedValueOnce(Response.json([fresh]))
    .mockResolvedValueOnce(Response.json([]));
  vi.stubGlobal('fetch', read);
  renderEvents();
  await tick(0);
  await tick();
  await tick();
  expect(metric('Events')).toBe('1');
  expect(screen.queryByText(old.sessionId)).toBeNull();
  expect(screen.getByText(fresh.sessionId)).toBeDefined();
  expect(read.mock.calls.map(([path]) => path)).toEqual([
    '/api/tracking/events', '/api/tracking/events/changes?limit=100&after=' + old.id,
    '/api/tracking/events', '/api/tracking/events/changes?limit=100&after=new_log',
  ]);
});

it('pauses after an in-flight full page while hidden and retries from its cursor on failure', async () => {
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  const page = Array.from({ length: 100 }, (_, i) => ({ ...fixtures.events[0], id: 'event_' + i }));
  let finish!: (response: Response) => void;
  const read = vi.fn()
    .mockResolvedValueOnce(Response.json([]))
    .mockImplementationOnce(() => new Promise<Response>((resolve) => { finish = resolve; }))
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(Response.json([{ ...fixtures.events[0], id: 'next' }]));
  vi.stubGlobal('fetch', read);
  renderEvents();
  await tick();
  hidden.mockReturnValue(true);
  fireEvent(document, new Event('visibilitychange'));
  await act(async () => finish(Response.json(page)));
  await tick(3000);
  expect(read).toHaveBeenCalledTimes(2);
  hidden.mockReturnValue(false);
  fireEvent(document, new Event('visibilitychange'));
  await tick(0);
  expect(screen.getByRole('alert').textContent).toContain('503');
  expect(metric('Events')).toBe('100');
  await tick();
  expect(metric('Events')).toBe('101');
  expect(read.mock.calls.slice(2).map(([path]) => path)).toEqual([
    '/api/tracking/events/changes?limit=100&after=event_99',
    '/api/tracking/events/changes?limit=100&after=event_99',
  ]);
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
  expect(screen.getByLabelText('6 of 7 steps complete')).toBeDefined();
});

it('defaults to the running experiment when a previous attempt finished during the repeat run', async () => {
  const promoted = fixtures.experiments[0];
  const startedAt = '2026-12-04T09:00:00.000Z';
  const next = {
    ...promoted, id: 'test_next', status: 'running', startedAt: promoted.finishedAt,
    finishedAt: null, decision: null, comparison: null,
    proposal: { ...promoted.proposal, id: 'proposal_next', createdAt: promoted.finishedAt },
  };
  const snapshots: Record<string, unknown> = {
    '/api/store': fixtures.view,
    '/api/agent/topics': fixtures.topics,
    '/api/agent/proposals': [],
    '/api/experiments': [promoted, next],
    '/api/simulation': { phase: 'complete', startedAt, detail: 'Traffic complete.' },
  };
  vi.stubGlobal('fetch', vi.fn(async (path: string) => Response.json(snapshots[path])));
  render(<AgenticLoop />);
  await tick(0);
  expect(screen.getByRole('link', { name: 'View A/B test' }).getAttribute('href')).toBe(
    '/experiments/test_next',
  );

  snapshots['/api/experiments'] = [{ ...promoted, finishedAt: '2026-12-04T08:59:59.000Z' }, next];
  await tick();
  expect(screen.getByRole('link', { name: 'View A/B test' }).getAttribute('href')).toBe('/experiments/test_next');
});

it('follows a new decision missed while hidden, even when the topic has an earlier attempt', async () => {
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  const first = { ...fixtures.experiments[0], status: 'demoted', decision: { outcome: 'demote', reasons: [] } };
  const second = {
    ...first, id: 'test_retry',
    proposal: { ...first.proposal, id: 'proposal_retry', attempt: 2 },
  };
  const tests = [first];
  const snapshots: Record<string, unknown> = {
    '/api/store': fixtures.view,
    '/api/agent/topics': fixtures.topics.map((row) => ({ ...row, customers: 1 })),
    '/api/agent/proposals': [],
    '/api/experiments': tests,
  };
  vi.stubGlobal('fetch', vi.fn(async (path: string) => Response.json(snapshots[path])));
  render(<AgenticLoop />);
  await tick(0);
  const picker = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Choose a loop' });
  const topicId = 'topic:thermal_top-product_description_misleading';
  fireEvent.change(picker, { target: { value: topicId } });
  fireEvent.click(screen.getByRole('button', { name: 'Propose, Upcoming' }));
  await tick();
  expect(picker.value).toBe(topicId);

  hidden.mockReturnValue(true);
  fireEvent(document, new Event('visibilitychange'));
  tests.push(second);
  await tick(3000);
  expect(picker.value).toBe(topicId);
  hidden.mockReturnValue(false);
  fireEvent(document, new Event('visibilitychange'));
  await tick(0);
  expect(picker.value).toBe('proposal:proposal_retry');
  expect(screen.getByText('Original kept')).toBeDefined();
  expect(screen.getByRole('heading', { name: 'Propose' })).toBeDefined();

  fireEvent.change(picker, { target: { value: topicId } });
  await tick();
  expect(picker.value).toBe(topicId);
  expect(screen.getByText('Gathering questions')).toBeDefined();
});

it('keeps the last events during a slow read or error and catches up when the tab returns', async () => {
  const first = fixtures.events[0];
  let finish!: (response: Response) => void;
  const read = vi.fn()
    .mockResolvedValueOnce(Response.json([first]))
    .mockImplementationOnce(() => new Promise<Response>((resolve) => { finish = resolve; }))
    .mockImplementation(async () => Response.json([{ ...first, id: 'next', sessionId: 'caught_up' }]));
  vi.stubGlobal('fetch', read);
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  const view = renderEvents();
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
  expect(read.mock.calls.map(([path]) => path)).toEqual([
    '/api/tracking/events',
    '/api/tracking/events/changes?limit=100&after=' + first.id,
    '/api/tracking/events/changes?limit=100&after=' + first.id,
  ]);
});

it('ignores an old API response after switching to demo data and stops network polling', async () => {
  let finish!: (response: Response) => void;
  const read = vi.fn(() => new Promise<Response>((resolve) => { finish = resolve; }));
  vi.stubGlobal('fetch', read);
  renderEvents();
  await act(async () => selectSource('demo'));
  await act(() => vi.dynamicImportSettled());
  await act(async () => finish(Response.json([{ ...fixtures.events[0], sessionId: 'stale_api_event' }])));
  await tick(5000);
  expect(screen.getByText(/Sample shop events/)).toBeDefined();
  expect(screen.queryByText('stale_api_event')).toBeNull();
  expect(read).toHaveBeenCalledTimes(1);
});
