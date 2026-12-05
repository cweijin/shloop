'use client';
import { useState } from 'react';
import Link from 'next/link';
import { api, eventPageSize } from '@/lib/api';
import { EventHistory, type EventFilter, type EventSnapshot, type ShopperFilter } from '@/lib/event-history';
import { liveUpdates, useResource } from '@/lib/use-resource';
import { isTestTraffic } from '@contracts/experiment';
import { variantLabel } from '@/lib/experiment-display';
import { productUrl, rm } from '@/lib/format';
import type { Experiment, Product, ShopEvent } from '@/lib/types';
import { Empty, Heading, Loading, Notice } from './ui';
const types = ['view', 'click', 'add_to_cart', 'buy', 'ask', 'leave'] as const;
const eventLabels = { view: 'Page view', click: 'Product click', add_to_cart: 'Added to cart', buy: 'Purchase', ask: 'Buyer question', leave: 'Left the shop' };
const reasons: Record<string, string> = {
  finished_browsing: 'Finished browsing', left_cart: 'Left items in cart', cart_abandoned: 'Left items in cart',
  just_browsing: 'Just browsing', over_budget: 'Over budget', not_worth_it: 'Did not meet their needs',
};
function reasonLabel(reason?: string) {
  if (!reason) return '—';
  if (reasons[reason]) return reasons[reason];
  const label = reason.replace(/^unclear:/, 'Question about ').replace(/[_:]+/g, ' ');
  return label.charAt(0).toUpperCase() + label.slice(1);
}
function EventProduct({ event, products, trials }: { event: ShopEvent; products?: Product[]; trials?: Experiment[] }) {
  if (!event.productId) return <>Whole store</>;
  const product = products?.find(item => item.id === event.productId);
  if (product) return <Link className="product-name" title={product.name} href={productUrl(product.id)}>{product.name}</Link>;
  const trial = trials?.find(item => item.id === event.experimentId);
  const bundle = trial?.proposal.patches.find(patch => patch.type === 'add_bundle' && patch.payload.id === event.productId);
  if (trial && typeof bundle?.payload.name === 'string') {
    return <Link className="product-name" title={bundle.payload.name}
      href={'/experiments/' + encodeURIComponent(trial.id)}>{bundle.payload.name}</Link>;
  }
  return <span className="product-name" title={event.productId}>{event.productId.replaceAll('_', ' ')}</span>;
}
const time = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kuala_Lumpur', dateStyle: 'short', timeStyle: 'short' });
async function loadEvents(_id: string, previous: EventSnapshot | undefined, requestNextPage: () => void) {
  if (previous) {
    const arrivals = await api.eventChanges(previous.cursor);
    if (arrivals) {
      if (arrivals.length === eventPageSize) requestNextPage();
      return arrivals.length ? previous.history.append(arrivals) : previous;
    }
  }
  return new EventHistory().append(await api.events());
}

export default function Events() {
  const { data, error, source } = useResource(loadEvents, liveUpdates);
  const { data: catalog } = useResource(api.store);
  const { data: trials } = useResource(api.experiments);
  const [shopper, setShopper] = useState<ShopperFilter>('all');
  const [filter, setFilter] = useState<EventFilter>('All');
  const [limit, setLimit] = useState(30);
  const group = data?.groups[shopper];
  const visible = data?.rows(filter, limit, shopper) ?? [];
  const matching = filter === 'All' ? group?.total : group?.counts[filter];
  return (
    <>
      <Heading title="Shop events" />
      <Notice errors={[error]} />
      {!data && !error && <Loading />}
      {data && group && (
        <>
          <div className="event-metrics">
            {[
              ['Events', group.total],
              ['Shopper sessions', group.sessions],
              ...types.map((t) => [eventLabels[t], group.counts[t] ?? 0]),
            ].map(([label, n]) => (
              <div className="panel" key={label}>
                <b>{n.toLocaleString()}</b>
                <span>{label}</span>
              </div>
            ))}
          </div>
          <p className="section-caption">
            {source === 'demo'
              ? 'Sample shop events · Kabus Travel Wear'
              : error
                ? 'Showing the last update · Retrying the connection…'
                : 'Checking for updates every second'}{' '}
            · Malaysia time
          </p>
          <section className="panel">
            <div className="section-head">
              <h2>Latest events</h2>
              <div className="event-filters">
                <select aria-label="Filter shoppers" value={shopper} onChange={e => {
                  setShopper(e.target.value as ShopperFilter);
                  setLimit(30);
                }}>
                  <option value="all">All shoppers</option>
                  <option value="real">Real shoppers</option>
                  <option value="test">Test shoppers</option>
                </select>
                <select
                  aria-label="Filter event type"
                  value={filter}
                  onChange={(e) => {
                    setFilter(e.target.value as EventFilter);
                    setLimit(30);
                  }}
                >
                  <option value="All">All events</option>
                  {types.map((t) => (
                    <option key={t} value={t}>{eventLabels[t]}</option>
                  ))}
                </select>
              </div>
            </div>
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    {['Time', 'Session', 'Shopper', 'Event', 'Product', 'Value', 'Reason'].map((h) => (
                      <th key={h}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {visible.map((e) => (
                    <tr key={e.id}>
                      <td title={e.at}>{time.format(new Date(e.at))}</td>
                      <td>{e.sessionId}</td>
                      <td>{e.arm ? 'Test · ' + variantLabel(e.arm) + ' (' + e.arm + ')' : isTestTraffic(e) ? 'Test · Unassigned' : 'Real shopper'}</td>
                      <td>{eventLabels[e.type]}</td>
                      <td><EventProduct event={e} products={catalog?.products} trials={trials} /></td>
                      <td>{e.value ? rm(e.value) : '—'}</td>
                      <td>{e.text || reasonLabel(e.reason)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!visible.length && <Empty>No matching events.</Empty>}
            {(matching ?? 0) > limit && (
              <button className="secondary" onClick={() => setLimit((n) => n + 30)}>
                Show more events
              </button>
            )}
          </section>
        </>
      )}
    </>
  );
}
