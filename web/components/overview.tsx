'use client';
import { useState } from 'react';
import Link from 'next/link';
import { api } from '@/lib/api';
import { useResource } from '@/lib/use-resource';
import {
  percent,
  productId,
  productName,
  questionUrl,
  rm,
  suggestionLabel,
  suggestionTitle,
} from '@/lib/format';
import { Badge, Empty, Heading, Loading, Notice } from './ui';
import { RevenueChart } from './revenue-chart';
import type { Overview } from '@/lib/types';

const period = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'Asia/Kuala_Lumpur',
});

function MonthlySales({ months }: { months: NonNullable<Overview['monthlySales']> }) {
  const max = Math.max(1, ...months.map((month) => month.value));
  return (
    <section className="panel">
      <h3>Sales by month</h3>
      <p className="section-caption">Recorded sales in the selected period</p>
      {months.length ? (
        <ul className="monthly-sales">
          {months.map(({ start, end, value }) => (
            <li key={start}>
              <span>{period.formatRange(new Date(start), new Date(end))}</span>
              <strong>{rm(value)}</strong>
              <div className="bar-track" aria-hidden="true">
                <div className="bar" style={{ width: (value / max) * 100 + '%' }} />
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <Empty>No sales activity recorded in this period.</Empty>
      )}
    </section>
  );
}

export default function OverviewPage() {
  const [range, setRange] = useState('30');
  const { data: o, error } = useResource(api.overview, { id: range });
  const suggestions = useResource(api.suggestions),
    catalog = useResource(api.store),
    experiments = useResource(api.experiments);
  const list = (suggestions.data || [])
    .filter((s) => s.verdict?.status !== 'fail')
    .sort((a, b) => (b.proposal.buyerCount || 0) - (a.proposal.buyerCount || 0));
  const unique = list
    .filter((s, i) => list.findIndex((p) => productId(p.proposal) === productId(s.proposal)) === i)
    .slice(0, 4);
  const metrics: [keyof NonNullable<Overview['changes']>, string, string][] = o
    ? [
        ['revenue', 'Revenue', rm(o.revenue)],
        ['ctr', 'Click-through rate', o.ctr === undefined ? '—' : percent(o.ctr)],
        ['cvr', 'Conversion rate', o.cvr === undefined ? '—' : percent(o.cvr)],
        ['orders', 'Orders', o.orders?.toLocaleString() ?? '—'],
      ]
    : [];
  const comparePeriods = range !== 'all' && (o?.previousVisits ?? 0) > 0;
  return (
    <>
      <Heading title="Business overview" accented />
      <Notice errors={[error, suggestions.error, catalog.error, experiments.error]} />
      {!o && !error && <Loading />}
      {o && (
        <section className="panel overview-metrics" aria-labelledby="overview-heading">
          <div className="section-head">
            <h2 id="overview-heading">Overview</h2>
            <select aria-label="Sales period" value={range} onChange={event => setRange(event.target.value)}>
              <option value="all">Full recorded period</option>
              <option value="30">Last 30 recorded days</option>
              <option value="60">Last 60 recorded days</option>
            </select>
          </div>
          {o.recordedPeriod && <p className="section-caption">
            {period.formatRange(new Date(o.recordedPeriod.start), new Date(o.recordedPeriod.end))}
            {comparePeriods && ' · Compared with the previous ' + range + ' days'}
          </p>}
          <dl className="metrics">
            {metrics.map(([key, label, value]) => {
              const delta = o.changes?.[key];
              // A percentage change from zero is undefined; report the movement in the metric's own unit.
              const base = o.previous?.[key], current = o[key];
              const absolute = typeof current === 'number' && base === 0 ? current : undefined;
              const difference = absolute === undefined ? undefined : key === 'revenue' ? rm(absolute)
                : key === 'orders' ? absolute + (absolute === 1 ? ' order' : ' orders') : (absolute * 100).toFixed(1) + ' pp';
              return (
                <div className="metric" key={key}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                  {comparePeriods && (delta !== undefined ? (
                    <dd className={'metric-change ' + (delta < 0 ? 'negative' : 'positive')}>
                      {delta < 0 ? '▼' : delta > 0 ? '▲' : '–'} {percent(Math.abs(delta))}
                    </dd>
                  ) : difference !== undefined && (
                    <dd className="metric-change">{absolute === 0 ? 'No change' : '+' + difference}</dd>
                  ))}
                </div>
              );
            })}
          </dl>
          <p className="section-caption" title="All recorded test traffic">Test shoppers: {(o.testOrders ?? 0).toLocaleString()} {o.testOrders === 1 ? 'order' : 'orders'}, {rm(o.testRevenue ?? 0)} (not counted in sales)</p>
        </section>
      )}
      <div className="overview-columns">
        <section className="overview-stack" aria-labelledby="sales-heading">
          <h2 id="sales-heading">Sales</h2>
          {o && (
            <>
              <RevenueChart series={o.dailyRevenue || []} />
              <MonthlySales months={o.monthlySales || []} />
            </>
          )}
        </section>
        <aside className="overview-stack" aria-label="Shop insights">
          <div className="section-head">
            <h2>AI suggestions</h2>
            <Link href="/suggestions">See all →</Link>
          </div>
          <div className="panel overview-suggestions">
            {unique.map((s) => {
              const p = s.proposal,
                id = productId(p);
              const test = experiments.data?.find((e) => e.proposal.id === p.id);
              return (
                <Link
                  className="list-row suggestion-row"
                  key={p.id}
                  href={'/suggestions#' + encodeURIComponent(p.id)}
                >
                  <strong>{suggestionTitle(p)}</strong>
                  <small className="product-name" title={id === 'store' ? 'Whole store' : productName(catalog.data?.products || [], id)}>
                    {id === 'store' ? 'Whole store' : productName(catalog.data?.products || [], id)}
                  </small>
                  <span className="suggestion-meta">
                    <Badge tone="blue">{suggestionLabel(s, test)}</Badge>
                    {p.buyerCount !== undefined && <small>{p.buyerCount} buyers asked</small>}
                  </span>
                </Link>
              );
            })}
            {!suggestions.data && !suggestions.error && <Loading />}
            {suggestions.data && !unique.length && <Empty>No suggestions yet.</Empty>}
          </div>
          {!!o?.demand?.length && (
            <section className="panel">
              <h3>Asked for, not sold</h3>
              {o.demand.map((d) => (
                <Link className="list-row" key={d.name} href={questionUrl('store', 'demand_gap', d.name)}>
                  <span>{d.name}</span>
                  <strong>{d.count} buyers</strong>
                </Link>
              ))}
            </section>
          )}
        </aside>
      </div>
    </>
  );
}
