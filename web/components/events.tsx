'use client';
import { useState } from 'react';
import Link from 'next/link';
import { api, eventPageSize } from '@/lib/api';
import { EventHistory, type EventFilter, type EventSnapshot } from '@/lib/event-history';
import { liveUpdates, useResource } from '@/lib/use-resource';
import { productUrl, rm } from '@/lib/format';
import { Empty, Heading, Loading, Notice } from './ui';
const types = ['view', 'click', 'add_to_cart', 'buy', 'ask', 'leave'] as const;
const time = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kuala_Lumpur', timeStyle: 'medium' });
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
  const [filter, setFilter] = useState<EventFilter>('All');
  const [limit, setLimit] = useState(30);
  const visible = data?.rows(filter, limit) ?? [];
  const matching = filter === 'All' ? data?.total : data?.counts[filter];
  return (
    <>
      <Heading title="Shop events" />
      <Notice errors={[error]} />
      {!data && !error && <Loading />}
      {data && (
        <>
          <div className="event-metrics">
            {[
              ['Events', data.total],
              ['Shopper sessions', data.sessions],
              ...types.map((t) => [t, data.counts[t] ?? 0]),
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
              <select
                aria-label="Filter event type"
                value={filter}
                onChange={(e) => {
                  setFilter(e.target.value as EventFilter);
                  setLimit(30);
                }}
              >
                <option>All</option>
                {types.map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </select>
            </div>
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    {['Time', 'Session', 'Arm', 'Event', 'Product', 'Value', 'Reason'].map((h) => (
                      <th key={h}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {visible.map((e) => (
                    <tr key={e.id}>
                      <td title={e.at}>{time.format(new Date(e.at))}</td>
                      <td>{e.sessionId}</td>
                      <td>{e.arm || '—'}</td>
                      <td>{e.type}</td>
                      <td>
                        {e.productId ? (
                          <Link href={productUrl(e.productId)}>{e.productId}</Link>
                        ) : (
                          'Whole store'
                        )}
                      </td>
                      <td>{e.value ? rm(e.value) : '—'}</td>
                      <td>{e.text || e.reason || '—'}</td>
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
