'use client';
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
      <p className="section-caption">Recorded revenue over the last 60 days</p>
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
  const { data: o, error } = useResource(api.overview);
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
  return (
    <>
      <Heading title="Business overview" accented />
      <Notice errors={[error, suggestions.error, catalog.error, experiments.error]} />
      {!o && !error && <Loading />}
      {o && (
        <section className="panel overview-metrics" aria-labelledby="overview-heading">
          <div className="section-head">
            <h2 id="overview-heading">Overview</h2>
            <small>Last 30 days vs previous 30</small>
          </div>
          <dl className="metrics">
            {metrics.map(([key, label, value]) => {
              const delta = o.changes?.[key];
              return (
                <div className="metric" key={key}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                  {delta !== undefined && (
                    <dd className={'metric-change ' + (delta < 0 ? 'negative' : 'positive')}>
                      {delta < 0 ? '▼' : delta > 0 ? '▲' : '–'} {percent(Math.abs(delta))}
                    </dd>
                  )}
                </div>
              );
            })}
          </dl>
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
                  <small>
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
