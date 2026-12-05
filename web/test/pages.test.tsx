import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Overview from '../components/overview';
import { Products, Versions } from '../components/products';
import { ExperimentDetail } from '../components/experiments';
import { Enquiries, EnquiryDetail, More } from '../components/enquiries';
import Suggestions from '../components/suggestions';
import Events from '../components/events';

describe('merchant dashboard with demo data', () => {
  beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_FIXTURES', '1');
    localStorage.clear();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        disconnect() {}
      },
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(() => {
        throw new Error('Unexpected network request');
      }),
    );
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });
  it.each([
    ['Business overview', <Overview />, 'RM18,868.00'],
    ['Products', <Products />, 'Fleece-lined Leggings'],
    ['Buyer questions', <Enquiries />, 'Store-wide questions'],
    ['AI suggestions', <Suggestions />, 'Needs your approval'],
    ['Shop events', <Events />, 'Latest events'],
    ['More', <More />, 'Ski pants'],
    ['A/B detail', <ExperimentDetail id="legs-warm-set" />, 'RM1,311.00'],
    [
      'Demand evidence',
      <EnquiryDetail id="store" topic="demand_gap" item="Ski pants" />,
      /Do you sell ski pants/,
    ],
  ] as const)('renders %s without network access', async (_, page, expected) => {
    render(page);
    expect((await screen.findAllByText(expected, { exact: false })).length).toBeGreaterThan(0);
    expect(fetch).not.toHaveBeenCalled();
  });
  it('filters the catalog by product identifier', async () => {
    render(<Products />);
    await screen.findByText('Fleece-lined Leggings');
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'W04' } });
    expect(screen.getByText('Fleece-lined Leggings')).toBeDefined();
    expect(screen.queryByText('Thermal Crew Top')).toBeNull();
  });
  it('approves a demand suggestion and moves it out of the approval queue', async () => {
    render(<Suggestions />);
    const title = await screen.findByRole('heading', { name: /Unmet demand/ });
    const card = title.closest('article')!;
    fireEvent.click(within(card).getByRole('button', { name: 'Approve suggestion' }));
    await screen.findByText('Suggestion approved.');
    const approved = await screen.findByRole('heading', { name: /^Approved/ });
    expect(within(approved.closest('section')!).getByRole('heading', { name: /Unmet demand/ })).toBeDefined();
  });

  it('confirms a catalog restore and shows the new live demo version', async () => {
    render(<Versions />);
    fireEvent.click(await screen.findByRole('button', { name: 'Restore this version' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm restore' }));
    await screen.findByText('Restored the catalog from v1.');
    expect(await screen.findByRole('heading', { name: 'v3 Live' })).toBeDefined();
  });
});
