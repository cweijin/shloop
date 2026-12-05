import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { fixtures } from '@contracts/fixture-data';
import { EXPERIMENT_STATUSES, type Patch } from '@contracts/index';
import { ExperimentDetail, Experiments } from '../components/experiments';
import AgenticLoop from '../components/agentic-loop';
import LoopHistory from '../components/loop-history';
import { Products } from '../components/products';
import Suggestions from '../components/suggestions';
import { Versions } from '../components/versions';
import { api } from '../lib/api';
import type { Patch as ViewPatch, StoreVersion } from '../lib/types';
import { variantLines } from '../lib/contract-views';
import { decisionSummary, promotionIsLive, testType } from '../lib/experiment-display';
import { experimentStatus } from '../lib/experiment-status';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

it('maps every declared API status and falls back safely for future or inherited keys', () => {
  for (const status of EXPERIMENT_STATUSES) expect(experimentStatus(status).phase).not.toBe('unknown');
  for (const value of ['future_state', 'constructor', null]) expect(experimentStatus(value)).toMatchObject({ phase: 'unknown', tone: 'neutral' });
});

it.each([
  ['model_failed', 'Stopped · model check failed', 'Test stopped', 'The model could not complete the page check (provider error)'],
  ['newer_state', 'Unknown test status', 'Test status unknown', 'The server reported an unrecognized test status'],
])('keeps %s visible across live, saved, product and suggestion screens', async (status, label, loopLabel, explanation) => {
  vi.stubEnv('NEXT_PUBLIC_FIXTURES', '0');
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-05T04:00:00Z'));
  const original = fixtures.experiments[0];
  const test = { ...original, id: 'trial', status, decision: null, comparison: null,
    modelFailure: status === 'model_failed' ? { status, stage: 'page_judgment', errorClass: 'provider_error' } : undefined };
  const routes: Record<string, unknown> = { '/api/experiments/trial': test, '/api/experiments': [test],
    '/api/store': fixtures.view, '/api/agent/topics': [], '/api/agent/proposals': [{ ...fixtures.proposal, proposal: test.proposal }],
    '/api/agent/history': [], '/api/agent/issues': [], '/api/simulation': { phase: 'idle' },
    '/api/experiments/trial/store?arm=A': fixtures.view, '/api/experiments/trial/store?arm=B': fixtures.view };
  vi.stubGlobal('fetch', async (path: string) => path in routes ? Response.json(routes[path]) : new Response(null, { status: 404 }));
  render(<Experiments />);
  expect(await screen.findByText(label)).toBeDefined();
  cleanup();
  render(<ExperimentDetail id="trial" />);
  expect(await screen.findByText(explanation, { exact: false })).toBeDefined();
  expect(screen.getByText(label)).toBeDefined();
  cleanup();
  render(<Suggestions />);
  expect(await screen.findByText(label)).toBeDefined();
  cleanup();
  render(<Products />);
  expect(await screen.findByText(fixtures.view.products[0].name)).toBeDefined();
  expect(screen.queryByText('● A/B test')).toBeNull();
  cleanup();
  render(<LoopHistory />);
  expect(await screen.findByText(loopLabel)).toBeDefined();
  cleanup();
  render(<AgenticLoop />);
  expect((await screen.findAllByText(loopLabel, { exact: false })).length).toBeGreaterThan(0);
});

it('explains a second-look hold using its actual alpha and matched rates', async () => {
  const e = fixtures.experiments[0], metrics = fixtures.comparison;
  const comparison = { ...metrics, a: { ...metrics.a, sessions: 200 }, b: { ...metrics.b, sessions: 200 },
    primary: { a: 0.49, b: 0.31, pValue: 0.03, method: 'exact_mcnemar', pairs: 200, relativeChange: -0.37 } };
  const decision = { outcome: 'hold', reasons: ['Recorded evidence'] };
  const row = { ...e, status: 'held', comparison, decision, evaluations: [{ look: 2, alpha: 0.02, final: true, comparison, decision }] };
  vi.stubGlobal('fetch', async (path: string) => Response.json(path.includes('/store?') ? fixtures.view : row));
  const trial = (await api.experiment('held'))!;
  expect(decisionSummary(trial)).toContain('Fewer shoppers needed to ask · 49% → 31% (p = 0.03)');
  expect(decisionSummary(trial)).toContain('Second evaluation with 200 shoppers per version');
  expect(decisionSummary(trial)).toContain('p < 0.02');
  expect(trial.controlProducts?.[0].name).toBe(fixtures.view.products[0].name);
});

it('compares a bundle with the priced quantities that a shopper could purchase separately', () => {
  const view = structuredClone(fixtures.view);
  const item = { ...view.products[0], price: 41.5 };
  view.products = [item];
  const payload = { id: 'pair', name: 'Travel pair', description: '', items: [{ productId: item.id, quantity: 2 }], price: 66.4 };
  const patch: Patch = { id: 'offer', type: 'add_bundle', productId: null, payload };
  expect(variantLines(view, [patch])).toEqual(['Current page, no bundle']);
  view.products.push({ ...item, ...payload, bundle: { items: payload.items } });
  expect(variantLines(view, [patch])).toEqual(['Travel pair', '2 × ' + item.name, 'Bundle price · RM66.40',
    'Bought separately · RM83.00', 'Save RM16.60 with the bundle']);
  expect(testType([{ ...patch, payload: { ...patch.payload }, target: 'store', sourceRefs: [] }])).toBe('Bundle offer');
});

it('links a published revision to frozen before and after wording, and labels B live only on the published branch', async () => {
  const test = fixtures.experiments[0], original = structuredClone(fixtures.view), changed = structuredClone(original);
  const patch = test.proposal.patches[0];
  if (patch.type !== 'update_content') throw new Error('Expected a description change');
  changed.products[0].description = patch.payload.value;
  changed.versionId = 'v1';
  const revision = { id: 'v1', parentId: 'v0', createdAt: test.finishedAt, patches: [patch], reason: 'experiment ' + test.id + ' promoted' };
  let current = changed;
  const routes: Record<string, unknown> = { '/api/store/versions': [revision], '/api/experiments': [test],
    ['/api/experiments/' + test.id]: test, ['/api/experiments/' + test.id + '/store?arm=A']: original,
    ['/api/experiments/' + test.id + '/store?arm=B']: changed, '/api/store/versions/v0/snapshot': original };
  vi.stubGlobal('fetch', async (path: string) => Response.json(path === '/api/store' ? current : routes[path]));
  routes['/api/agent/proposals'] = [{ proposal: test.proposal, verdict: fixtures.proposal.verdict }];
  routes['/api/agent/topics'] = [];
  render(<Suggestions />);
  fireEvent.click(await screen.findByText('View details'));
  const beforeAndAfter = (await screen.findByText(original.products[0].description)).closest('.change-lines')!;
  expect(within(beforeAndAfter as HTMLElement).getByText(patch.payload.value)).toBeDefined();
  cleanup();
  render(<Versions />);
  const card = (await screen.findByRole('heading', { name: /Description change/ })).closest('section')!;
  expect(await within(card).findByText(original.products[0].description)).toBeDefined();
  expect(within(card).getByText(patch.payload.value)).toBeDefined();
  expect(within(card).getByRole('link', { name: 'View A/B test' }).getAttribute('href')).toBe('/experiments/' + test.id);
  cleanup();
  render(<ExperimentDetail id={test.id}/>);
  expect(await screen.findByRole('heading', { name: 'Version B · Now live' })).toBeDefined();
  expect(screen.getByRole('heading', { name: 'Version A · Original' })).toBeDefined();
  cleanup();
  current = original;
  render(<ExperimentDetail id={test.id}/>);
  expect(await screen.findByRole('heading', { name: 'Version B · Promoted' })).toBeDefined();
  expect(screen.queryByRole('heading', { name: 'Version B · Now live' })).toBeNull();
});


it('keeps a promotion live across unrelated fields, bundles, and restoration of its winning wording', () => {
  const description: ViewPatch = { id: 'd', type: 'update_content', target: 'product:top', sourceRefs: [],
    payload: { field: 'description', value: 'Winning copy' } };
  const bundle: ViewPatch = { id: 'b', type: 'add_bundle', target: 'store', sourceRefs: [],
    payload: { id: 'travel', name: 'Travel Set', description: 'Two tops' } };
  const changes = (patches: ViewPatch[], later: ViewPatch[][]) => {
    const base: StoreVersion = { id: 'v1', parentId: 'v0', patches, reason: 'experiment test promoted', createdAt: '' };
    const versions = [base, ...later.map((rows, i) => ({
      ...base, id: 'v' + (i + 2), parentId: 'v' + (i + 1), patches: rows, reason: 'Another revision',
    }))];
    return promotionIsLive('test', versions, versions.at(-1)!.id);
  };
  const rename = { ...description, payload: { field: 'name', value: 'New name' } };
  const rewrite = { ...description, payload: { field: 'description', value: 'Changed again' } };
  expect(changes([description], [[rename]])).toBe(true);
  expect(changes([description], [[rewrite]])).toBe(false);
  expect(changes([description], [[rewrite], [description]])).toBe(true);
  expect(changes([bundle], [[{ ...bundle, payload: { ...bundle.payload, id: 'another' } }]])).toBe(true);
  expect(changes([bundle], [[{ ...rename, target: 'travel' }]])).toBe(false);
});
