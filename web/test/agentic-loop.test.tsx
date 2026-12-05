import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import AgenticLoop from '../components/agentic-loop';
import { api } from '../lib/api';
import { loopProgress, merchantLoops } from '../lib/agentic-loop';
import { readExperiments, readSuggestions, readTopics } from '../lib/fixtures';

beforeEach(() => {
  localStorage.clear();
  vi.stubEnv('NEXT_PUBLIC_FIXTURES', '1');
});
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

it('starts at five distinct buyers for one product and topic, even with extra messages', () => {
  const group = { ...readTopics()[0], count: 4, messageIds: ['m1', 'm2', 'm3', 'm4', 'm5'] };
  const other = { ...group, id: 'other-topic', topic: 'bundle_offer', count: 1 };
  const watching = merchantLoops([group, other], [], []);
  expect(watching.map((loop) => loopProgress(loop).completed)).toEqual([0, 0]);
  const [ready] = merchantLoops([{ ...group, count: 5 }], [], []);
  expect(loopProgress(ready)).toMatchObject({ completed: 1, label: 'Threshold reached' });
});

it('keeps untested, below-threshold suggestions in the gathering stage and joins tests by proposal ID', () => {
  const loops = merchantLoops(readTopics(), readSuggestions(), readExperiments());
  expect(
    loops
      .filter((loop) => loop.group?.id === 'B01-product_name_misleading')
      .map((loop) => loopProgress(loop).completed),
  ).toEqual([0]);
  const test = loops.filter((loop) => loop.proposal?.id === 'legs-socks');
  expect(test).toHaveLength(1);
  expect(loopProgress(test[0]).label).toBe('Test running');
});

it('moves from successful validation to the existing A/B test without a merchant action', async () => {
  render(<AgenticLoop />);
  fireEvent.change(await screen.findByRole('combobox', { name: 'Choose a loop' }), {
    target: { value: 'proposal:legs-socks' },
  });
  const diagram = within(screen.getByRole('group', { name: 'Loop progress' }));
  expect(diagram.getAllByRole('button').map((button) => button.getAttribute('aria-label'))).toEqual([
    'Trigger, Complete',
    'Diagnose, Complete',
    'Propose, Complete',
    'Validate, Complete',
    'A/B test, Current',
    'Decide & publish, Upcoming',
    'Learn, Upcoming',
  ]);
  expect(screen.getByLabelText('4 of 7 steps complete')).toBeDefined();
  expect(screen.getByRole('link', { name: 'View A/B test' }).getAttribute('href')).toBe(
    '/experiments/legs-warm-set',
  );
  fireEvent.click(diagram.getByRole('button', { name: 'Validate, Complete' }));
  expect(screen.getByText('Passed store rules')).toBeDefined();
  expect(screen.queryByRole('link', { name: 'Review suggestion' })).toBeNull();
  fireEvent.click(diagram.getByRole('button', { name: 'Trigger, Complete' }));
  expect(screen.getByRole('link', { name: 'View buyer questions' }).getAttribute('href')).toBe(
    '/enquiries/B02?topic=bundle_swap',
  );
});

it('keeps a passed proposal waiting while another test is active', async () => {
  render(<AgenticLoop />);
  fireEvent.change(await screen.findByRole('combobox', { name: 'Choose a loop' }), {
    target: { value: 'proposal:duo-colours' },
  });
  expect(screen.getByText('Validated · awaiting automatic test start')).toBeDefined();
  expect(screen.queryByRole('link', { name: 'View A/B test' })).toBeNull();
});

it('shows the blocking rule before testing', async () => {
  render(<AgenticLoop />);
  fireEvent.change(await screen.findByRole('combobox', { name: 'Choose a loop' }), {
    target: { value: 'proposal:waterproof' },
  });
  expect(screen.getByRole('button', { name: 'Validate, Blocked' }).getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByText('The catalog does not support a waterproof claim.')).toBeDefined();
  fireEvent.click(screen.getByRole('button', { name: 'A/B test, Upcoming' }));
  expect(screen.getByText('The catalog does not support a waterproof claim.')).toBeDefined();
  expect(screen.queryByRole('link', { name: 'View A/B test' })).toBeNull();
  expect(screen.queryByRole('link', { name: 'Review suggestion' })).toBeNull();
});

it('replays questions, validation and the recorded A/B test across dashboard pages', async () => {
  const fetch = vi.spyOn(globalThis, 'fetch');
  vi.useFakeTimers();
  sessionStorage.clear();
  try {
    const allEvents = await api.events();
    const fullRevenue = (await api.overview()).revenue;
    const view = render(<AgenticLoop />);
    await act(() => vi.dynamicImportSettled());
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Start simulation' })));
    expect(screen.getByRole('button', { name: 'Simulation running' }).hasAttribute('disabled')).toBe(true);
    const trigger = () => api.topics().then(groups => groups.find(group => group.id === 'B02-bundle_swap')!);
    expect((await trigger()).count).toBe(1);
    expect((await api.events()).length).toBeLessThan(allEvents.length);
    expect((await api.overview()).revenue).toBeLessThan(fullRevenue);
    expect(await api.experiment('legs-warm-set')).toBeNull();
    expect((await api.suggestions()).some(row => row.proposal.id === 'legs-socks')).toBe(false);

    view.unmount();
    await vi.advanceTimersByTimeAsync(8000);
    render(<AgenticLoop />);
    await act(() => vi.dynamicImportSettled());
    expect((await trigger()).count).toBe(5);
    expect(screen.getByText('Threshold reached')).toBeDefined();
    const status = within(screen.getByRole('status'));
    expect(status.getByRole('link', { name: 'View buyer questions' }).getAttribute('href')).toBe(
      '/enquiries/B02?topic=bundle_swap',
    );

    await act(() => vi.advanceTimersByTimeAsync(3200));
    expect((await api.suggestions()).find(row => row.proposal.id === 'legs-socks')?.verdict).toBeUndefined();
    expect(status.getByRole('link', { name: 'View shop events' }).getAttribute('href')).toBe('/events');
    await act(() => vi.advanceTimersByTimeAsync(1600));
    expect((await api.suggestions()).find(row => row.proposal.id === 'legs-socks')?.verdict?.status).toBe('pass');
    await act(() => vi.advanceTimersByTimeAsync(1600));
    expect((await api.experiment('legs-warm-set'))?.finished).toEqual({ A: 0, B: 0 });
    await act(() => vi.advanceTimersByTimeAsync(1600));
    expect(screen.getByRole('link', { name: 'View A/B test' })).toBeDefined();
    expect((await api.experiment('legs-warm-set'))?.result?.a.sessions).toBe(184);
    expect(await api.events()).toHaveLength(allEvents.length);
    expect((await api.overview()).revenue).toBe(fullRevenue);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Run again' })));
    expect((await trigger()).count).toBe(1);
    expect(fetch).not.toHaveBeenCalled();
  } finally {
    cleanup();
    sessionStorage.clear();
    vi.useRealTimers();
    fetch.mockRestore();
  }
});
