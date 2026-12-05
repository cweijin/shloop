import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fixtures } from '@contracts/fixture-data';
import AgenticLoop from '../components/agentic-loop';
import { api } from '../lib/api';
import { defaultLoop, loopGroup, loopProgress, merchantLoops } from '../lib/agentic-loop';
import { experimentView, storeView } from '../lib/contract-views';
import { topicName } from '../lib/format';
import { journalHistory } from '../lib/saved-loop-history';
import type { Experiment } from '../lib/types';

const original = experimentView(fixtures.experiments[0]);
const group = (topic: string, count: number) => ({ id: 'item-' + topic, productId: 'item', topic, count });
function test(id: string, status: Experiment['status'], at: string): Experiment {
  return { ...original, id, proposal: { ...original.proposal, id }, status,
    finishedAt: status === 'running' ? null : at, startedAt: at };
}
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.stubEnv('NEXT_PUBLIC_FIXTURES', '1');
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllEnvs(); });

it('groups running trials, finished trials by decision date, and ordinary gathering issues by distinct buyers', () => {
  const trials = [test('early', 'held', '2026-01-01'), test('run', 'running', '2024-01-01'), test('recent', 'promoted', '2026-02-01')];
  const topics = [group('bundle_offer', 1), group('option_add', 4), group('policy_misleading', 4)];
  const loops = merchantLoops(topics, [], trials);
  expect(loops.map(l => l.id)).toEqual(['proposal:run', 'proposal:recent', 'proposal:early', 'topic:item-option_add', 'topic:item-bundle_offer']);
  expect(loops.map(loopGroup)).toEqual(['In progress', 'Finished', 'Finished', 'Gathering questions', 'Gathering questions']);
  expect(defaultLoop(loops)?.test?.id).toBe('run');
  expect(defaultLoop(merchantLoops(topics, [], [trials[0], trials[2]]))?.test?.id).toBe('recent');
  const newerHold = test('latest-hold', 'held', '2027-01-01');
  const finished = merchantLoops(topics, [], [...trials.filter(t => t.status !== 'running'), newerHold]);
  expect(finished[0].test?.id).toBe('latest-hold');
  expect(defaultLoop(finished)?.test?.id).toBe('recent');
  expect(topicName('option_add')).toBe('Wants a new option (colour, size)');
  expect(topicName('bundle_swap')).toBe(topicName('option_add'));
});

it('renders the saved decision, publication and lesson after the live trial is unavailable and reads the original control for Before', async () => {
  const { proposal, verdict } = fixtures.proposal;
  const experimentId = 'prior-experiment';
  const lesson = { at: '2026-12-01T00:00:00Z', experimentId, publishedVersionId: 'v_published', controlVersionId: 'v_before',
    takeaway: 'Show the warmth guidance first.', reviewedBy: 'codex_astra', model: 'gpt-6.2-sol',
    comparison: fixtures.comparison, decision: { outcome: 'promote' as const, reasons: ['Measured improvement.'] } };
  vi.spyOn(api, 'journalAttempts').mockResolvedValue(journalHistory([{ proposal, verdict, baseVersion: 'v_before', experimentId, lesson }], []));
  vi.spyOn(api, 'topics').mockResolvedValue([]);
  vi.spyOn(api, 'suggestions').mockResolvedValue([]);
  vi.spyOn(api, 'experiments').mockResolvedValue([]);
  vi.spyOn(api, 'experiment').mockResolvedValue(null);
  const before = storeView(fixtures.view);
  vi.spyOn(api, 'versionSnapshot').mockResolvedValue({ ...before, versionId: 'v_before' });
  vi.spyOn(api, 'store').mockResolvedValue({ ...before, versionId: 'v_published',
    products: before.products.map(p => ({ ...p, page: { ...p.page, description: 'Subsequently revised' } })) });
  render(<AgenticLoop />);
  expect(await screen.findByLabelText('7 of 7 steps complete')).toBeDefined();
  expect(screen.getByText('Published store version · v_published')).toBeDefined();
  expect(screen.getByRole('link', { name: 'Version history' }).getAttribute('href')).toBe('/products/versions');
  fireEvent.click(screen.getByRole('button', { name: 'Learn, Complete' }));
  expect(screen.getByText(lesson.takeaway)).toBeDefined();
  expect(screen.getByText(lesson.model)).toBeDefined();
  fireEvent.click(screen.getByRole('button', { name: 'Propose, Complete' }));
  expect(await screen.findByText('Control version · v_before')).toBeDefined();
  const panel = screen.getByRole('region', { name: 'Propose' });
  expect(within(panel).getByText('Before')).toBeDefined();
  expect(within(panel).getByText('After')).toBeDefined();
  expect(await within(panel).findByText(before.products.find(p => p.id === proposal.trigger.productId)!.page.description)).toBeDefined();
  expect(within(panel).queryByText('Subsequently revised')).toBeNull();
});

it('keeps a model-stopped trial and a future status inspectable without a completed decision or lesson', async () => {
  const future = test('future', 'future_state' as Experiment['status'], '2026-02-01');
  const failed = test('stopped', 'model_failed', '2026-02-01');
  vi.spyOn(api, 'experiments').mockResolvedValue([future, failed]);
  vi.spyOn(api, 'topics').mockResolvedValue([]);
  vi.spyOn(api, 'suggestions').mockResolvedValue([]);
  vi.spyOn(api, 'journalAttempts').mockResolvedValue([]);
  render(<AgenticLoop />);
  const picker = await screen.findByRole('combobox', { name: 'Choose a loop' });
  fireEvent.change(picker, { target: { value: 'proposal:stopped' } });
  expect(screen.getByRole('button', { name: 'A/B test, Blocked' })).toBeDefined();
  fireEvent.click(screen.getByRole('button', { name: 'Decide & publish, Upcoming' }));
  expect(screen.getByText('The test stopped before a decision was recorded.')).toBeDefined();
  fireEvent.change(picker, { target: { value: 'proposal:future' } });
  expect(screen.getByText('Test status unknown')).toBeDefined();
  expect(screen.getByText(/unrecognized test status/)).toBeDefined();
  fireEvent.click(screen.getByRole('button', { name: 'Learn, Upcoming' }));
  expect(screen.getByText('No saved lesson yet.')).toBeDefined();
  expect(loopProgress({ id: 'p', product: 'item', test: test('p', 'promoted', '2026-02-01') }))
    .toMatchObject({ completed: 6, label: 'Version B won' });
});

it('distinguishes a measurement pause, an exhausted plan and a failed rules check before testing starts', async () => {
  const trigger = { productId: 'item', topic: 'option_add', customers: 5 };
  vi.spyOn(api, 'topics').mockResolvedValue([]);
  vi.spyOn(api, 'experiments').mockResolvedValue([]);
  vi.spyOn(api, 'suggestions').mockResolvedValue([]);
  vi.spyOn(api, 'parkedIssues').mockResolvedValue([{ trigger, status: 'not_measurable', reason: 'Too little measurable demand.' }]);
  render(<AgenticLoop />);
  expect(await screen.findByRole('button', { name: 'A/B test, Blocked' })).toBeDefined();
  expect(screen.getByText('Too little measurable demand.')).toBeDefined();
  expect(screen.getByText('Paused before testing')).toBeDefined();
  fireEvent.click(screen.getByRole('button', { name: 'Validate, Complete' }));
  expect(screen.getByText('Passed store rules')).toBeDefined();
  const base = { id: 'issue:item-option_add', product: 'item' };
  expect(loopProgress({ ...base, issue: { trigger, status: 'exhausted' } }).completed).toBe(2);
  expect(loopProgress({ ...base, issue: { trigger, status: 'model_failed', failure: { stage: 'seller_rules' } } }).completed).toBe(3);
});
