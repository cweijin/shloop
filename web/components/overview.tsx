'use client';
import Link from 'next/link';
import { api } from '@/lib/api';
import { useResource } from '@/lib/use-resource';
import { percent, productId, productName, questionUrl, rm } from '@/lib/format';
import { Badge, Empty, Heading, Loading, Notice } from './ui';
import { RevenueChart } from './revenue-chart';
import type { Overview } from '@/lib/types';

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
        ['orders', 'Orders', o.orders?.toLocaleString() ?? '—'],
        ['cvr', 'Conversion rate', o.cvr === undefined ? '—' : percent(o.cvr)],
        ['ctr', 'Click-through rate', o.ctr === undefined ? '—' : percent(o.ctr)],
      ]
    : [];
  return (
    <>
      <Heading title="Business overview">Last 30 days, compared with the 30 before</Heading>
      <Notice errors={[error, suggestions.error, catalog.error, experiments.error]} />
      {!o && !error && <Loading />}
      {o && (
        <>
          <div className="metrics">
            {metrics.map(([key, label, value]) => {
              const delta = o.changes?.[key];
              return (
                <section className="panel metric" key={key}>
                  <h2>{label}</h2>
                  <strong>{value}</strong>
                  {delta !== undefined && (
                    <span className={delta < 0 ? 'negative' : 'positive'}>
                      {delta < 0 ? '▼' : '▲'} {percent(Math.abs(delta))}
                    </span>
                  )}
                </section>
              );
            })}
          </div>
          <RevenueChart series={o.dailyRevenue || []} />
        </>
      )}
      <div className="overview-bottom">
        <section className="panel">
          <div className="section-head">
            <h2>AI suggestions</h2>
            <Link href="/suggestions">See all →</Link>
          </div>
          {unique.map((s) => {
            const p = s.proposal,
              id = productId(p);
            const testing = experiments.data?.some((e) => e.proposal.id === p.id && e.status === 'running');
            const label = s.approved
              ? 'Approved'
              : s.verdict?.status === 'needs_approval'
                ? 'Needs approval'
                : testing
                  ? 'Testing'
                  : 'Validated';
            return (
              <Link
                className="list-row suggestion-row"
                key={p.id}
                href={'/suggestions#' + encodeURIComponent(p.id)}
              >
                <strong>
                  {id === 'store' ? 'Whole store' : productName(catalog.data?.products || [], id)}
                </strong>
                {p.buyerCount !== undefined && <span className="muted">{p.buyerCount} buyers asked</span>}
                <Badge tone={label === 'Needs approval' ? 'amber' : 'blue'}>{label}</Badge>
              </Link>
            );
          })}
          {suggestions.data && !unique.length && <Empty>No suggestions yet.</Empty>}
        </section>
        <section className="panel">
          <h2>Asked for, not sold</h2>
          {o?.demand?.map((d) => (
            <Link className="list-row" key={d.name} href={questionUrl('store', 'demand_gap', d.name)}>
              <span>{d.name}</span>
              <strong>{d.count} buyers</strong>
            </Link>
          ))}
          {o && !o.demand?.length && <Empty>No demand gaps reported.</Empty>}
        </section>
      </div>
    </>
  );
}
