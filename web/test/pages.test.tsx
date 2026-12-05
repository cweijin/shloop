import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Overview from '../components/overview';
import { RevenueChart } from '../components/revenue-chart';
import { Products, ProductDetail, Versions } from '../components/products';
import { ExperimentDetail } from '../components/experiments';
import { Enquiries, EnquiryDetail } from '../components/enquiries';
import { api } from '../lib/api';
import AllQuestions from '../components/all-questions';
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
    ['Buyer questions', <Enquiries />, 'Demand gaps'],
    ['AI suggestions', <Suggestions />, 'Validated changes'],
    ['Shop events', <Events />, 'Latest events'],
    ['All buyer questions', <AllQuestions />, '115 messages'],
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
  it('draws one revenue line with a fading fill and reads daily changes during keyboard navigation', () => {
    const values = [100.1, 100.2, 75.2, 75.2];
    render(<RevenueChart series={values.map((value, i) => ({ date: '2026-12-0' + (i + 1), value }))} />);
    const chart = screen.getByRole('img', { name: /Daily revenue/ });
    expect(chart.querySelectorAll('path[stroke]')).toHaveLength(1);
    const gradient = chart.querySelector('linearGradient')!;
    expect(chart.querySelector('path[fill^="url"]')?.getAttribute('fill')).toBe(`url(#${gradient.id})`);
    expect(gradient.lastElementChild?.getAttribute('stop-opacity')).toBe('0');
    fireEvent.focus(chart);
    expect(screen.getByText('1 Dec · RM100.10')).toBeDefined();
    for (const label of ['Up RM0.10', 'Down RM25.00', 'No change']) {
      fireEvent.keyDown(chart, { key: 'ArrowRight' });
      expect(screen.getByText(label, { exact: false })).toBeDefined();
    }
  });

  it('links the category index to every individual question and filters by question text', async () => {
    const { container, unmount } = render(<Enquiries />);
    await screen.findByText('Ski pants');
    expect(screen.queryByRole('heading', { name: 'Store policies' })).toBeNull();
    expect(container.querySelector('a[href*="topic=policy_misleading"]')).toBeNull();
    expect(screen.getByRole('link', { name: 'View all questions →' }).getAttribute('href')).toBe(
      '/enquiries/all',
    );
    unmount();
    render(<AllQuestions />);
    await screen.findByText('115 messages');
    expect(screen.getAllByRole('listitem')).toHaveLength(115);
    fireEvent.change(screen.getByRole('searchbox'), {
      target: { value: 'can I choose colour for the Thermal Duo' },
    });
    const row = screen.getByRole('listitem');
    expect(within(row).getByRole('link').getAttribute('href')).toBe('/enquiries/B01?topic=bundle_swap');
    fireEvent.click(screen.getByRole('button', { name: 'Whole store' }));
    expect(screen.getByText('No messages match your search or filters.')).toBeDefined();
  });

  it('counts the same persisted buyer questions on product cards, product detail and enquiries after a loop', async () => {
    const item = (await api.store()).products[0];
    const groups = [{ id: 'saved-topic', productId: item.id, topic: 'none', count: 1, messageIds: ['m'],
      messages: [{ id: 'm', productId: item.id, enquiryId: 'e', customerId: 'b', text: 'My question', at: '2026-11-15T00:00:00Z' }] }];
    const feed = vi.spyOn(api, 'buyerQuestions').mockResolvedValue({ groups, examplesOnly: false });
    const openCounts = vi.spyOn(api, 'topics').mockResolvedValue([]);
    try {
      for (const view of [<Products />, <ProductDetail id={item.id} />, <EnquiryDetail id={item.id} />]) {
        const page = render(view);
        expect(await screen.findByText('1 question · 1 buyer')).toBeDefined();
        page.unmount();
      }
      expect(openCounts).not.toHaveBeenCalled();
    } finally {
      feed.mockRestore();
      openCounts.mockRestore();
    }
  });

  it('filters the catalog by product identifier', async () => {
    render(<Products />);
    await screen.findByText('Fleece-lined Leggings');
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'W04' } });
    expect(screen.getByText('Fleece-lined Leggings')).toBeDefined();
    expect(screen.queryByText('Thermal Crew Top')).toBeNull();
  });
  it('shows automatic testing and keeps stock requests outside the test queue', async () => {
    render(<Suggestions />);
    const demand = (await screen.findByRole('heading', { name: /stock ski pants/i })).closest('article')!;
    expect(within(demand).queryByRole('link', { name: /View A.B test/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /approve|review/i })).toBeNull();
    expect(await screen.findByRole('link', { name: /View A.B test/ })).toBeDefined();
    const blocked = screen.getByText('The catalog does not support a waterproof claim.').closest('article')!;
    const details = blocked.querySelector('details')!;
    expect(details.open).toBe(false);
    expect(within(details).getByText(/Buyers asked if the down jacket is waterproof/)).toBeDefined();
    fireEvent.click(within(blocked).getByText('View details'));
    expect(details.open).toBe(true);
  });

  it('confirms a catalog restore and shows the new live demo version', async () => {
    render(<Versions />);
    fireEvent.click(await screen.findByRole('button', { name: 'Restore this version' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm restore' }));
    await screen.findByText('Restored the catalog from v1.');
    const restored = (await screen.findByRole('heading', { name: 'Catalog restored' })).closest('section')!;
    expect(within(restored).getByText('Live')).toBeDefined();
    expect(within(restored).getByText(/Version v3/)).toBeDefined();
  });
});
