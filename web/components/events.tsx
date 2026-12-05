'use client';
import { useState } from 'react';
import Link from 'next/link';
import { api } from '@/lib/api';
import { liveUpdates, useResource } from '@/lib/use-resource';
import { productUrl, rm } from '@/lib/format';
import { Empty, Heading, Loading, Notice } from './ui';
const types = ['view', 'click', 'add_to_cart', 'buy', 'ask', 'leave'];
const time = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kuala_Lumpur', timeStyle: 'medium' });
export default function Events() {
  const res = useResource(api.events, liveUpdates),
    [filter, setFilter] = useState('All'),
    [limit, setLimit] = useState(30);
  const events = res.data || [],
    visible = events
      .filter((e) => filter === 'All' || e.type === filter)
      // Tracking appends in arrival order. Show newer arrivals first when a batch shares a timestamp.
      .reverse()
      .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  return (
    <>
      <Heading title="Shop events" />
      <Notice errors={[res.error]} />
      {!res.data && !res.error && <Loading />}
      {res.data && (
        <>
          <div className="event-metrics">
            {[
              ['Events', events.length],
              ['Shopper sessions', new Set(events.map((e) => e.sessionId)).size],
              ...types.map((t) => [t, events.filter((e) => e.type === t).length]),
            ].map(([label, n]) => (
              <div className="panel" key={label}>
                <b>{n.toLocaleString()}</b>
                <span>{label}</span>
              </div>
            ))}
          </div>
          <p className="section-caption">
            {res.source === 'demo'
              ? 'Sample shop events · Kabus Travel Wear'
              : res.error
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
                  setFilter(e.target.value);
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
                  {visible.slice(0, limit).map((e) => (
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
            {visible.length > limit && (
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
