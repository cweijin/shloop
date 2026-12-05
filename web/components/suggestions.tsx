'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { api } from '@/lib/api';
import { useResource } from '@/lib/use-resource';
import { productId, productName, questionUrl, suggestionLabel, suggestionTitle } from '@/lib/format';
import { experimentStatus } from '@/lib/experiment-status';
import { frozenControl } from '@/lib/experiment-control';
import type { Experiment, Proposal } from '@/lib/types';
import { PatchChanges } from './patch-changes';
import { Badge, BlockingRules, Empty, Heading, Loading, Notice } from './ui';

const groups = [
  ['pass', 'Validated changes'],
  ['pending', 'Awaiting validation'],
  ['fail', 'Blocked by your rules'],
  ['demand', 'Buyer requests'],
] as const;

async function suggestionControl(key: string) {
  const [id, experimentId, base] = JSON.parse(key);
  if (experimentId) return frozenControl(experimentId, base);
  const saved = (await api.journalAttempts()).find(row => row.proposal.id === id);
  return frozenControl(saved?.test?.id, saved?.test?.controlVersionId ?? saved?.baseVersion);
}
function SuggestionChanges({ proposal, test }: { proposal: Proposal; test?: Experiment }) {
  const key = JSON.stringify([proposal.id, test?.id, test?.controlVersionId]);
  const control = useResource(suggestionControl, { id: key, pollMs: 86400000 });
  return <>
    <PatchChanges patches={proposal.patches} products={control.data} />
    <Notice errors={[control.error]} />
  </>;
}

export default function Suggestions() {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const all = useResource(api.suggestions),
    store = useResource(api.store),
    evidence = useResource(api.topics),
    tests = useResource(api.experiments);
  const ready = !!all.data;
  useEffect(() => {
    if (!ready) return;
    const scroll = () => {
      if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
    };
    scroll();
    window.addEventListener('hashchange', scroll);
    return () => window.removeEventListener('hashchange', scroll);
  }, [ready]);
  const products = store.data?.products || [];
  const rows = (all.data || [])
    .map((suggestion) => {
      const { proposal, verdict } = suggestion;
      const status =
        verdict?.status === 'fail' || verdict?.status === 'pass'
          ? verdict.status
          : proposal.topic === 'demand_gap'
            ? 'demand'
            : 'pending';
      const group = evidence.data?.find((g) => g.id === proposal.triggerId);
      const test = tests.data?.find((t) => t.proposal.id === proposal.id);
      return { suggestion, status, group, test, buyers: proposal.buyerCount ?? group?.count };
    })
    .sort(
      (a, b) =>
        Number(b.test?.status === 'running') - Number(a.test?.status === 'running') ||
        (b.buyers ?? 0) - (a.buyers ?? 0),
    );
  return (
    <>
      <Heading title="AI suggestions" accented>Store changes suggested from buyer questions.</Heading>
      <Notice errors={[all.error, store.error, evidence.error, tests.error]} />
      {!all.data && !all.error && <Loading />}
      {all.data?.length === 0 && <Empty>No suggestions yet.</Empty>}
      {groups.map(([status, title]) => {
        const section = rows.filter((row) => row.status === status);
        if (!section.length) return null;
        return (
          <section className="list-section" key={status}>
            <h2>
              {title} <span className="count">{section.length}</span>
            </h2>
            <div className="panel suggestion-list">
              {section.map(({ suggestion, group, test, buyers }) => {
                const { proposal: p, verdict } = suggestion;
                const id = productId(p),
                  headline = suggestionTitle(p);
                const quotes = p.evidence?.length
                  ? p.evidence
                  : (group?.messages?.map((m) => m.text) ?? group?.examples);
                return (
                  <article id={p.id} className="suggestion" key={p.id}>
                    <div className="section-head">
                      <h3>{headline}</h3>
                      {status === 'pass' && (
                        <Badge tone={test ? experimentStatus(test.status).tone : 'blue'}>
                          {suggestionLabel(suggestion, test)}
                        </Badge>
                      )}
                    </div>
                    <p className="suggestion-meta product-name" title={productName(products, id)}>
                      {id === 'store' ? 'Whole store' : productName(products, id)}
                      {buyers !== undefined &&
                        ' · ' + buyers + (buyers === 1 ? ' buyer asked' : ' buyers asked')}
                    </p>
                    {verdict?.status === 'fail' && <BlockingRules verdict={verdict} />}
                    <details className="suggestion-details" onToggle={event => {
                      const open = event.currentTarget.open;
                      setExpanded(state => state[p.id] === open ? state : { ...state, [p.id]: open });
                    }}>
                      <summary>View details</summary>
                      <p>{p.hypothesis}</p>
                      {!p.patches.length && p.change && p.change !== headline && <p>{p.change}</p>}
                      {expanded[p.id] && p.patches.length > 0 && <SuggestionChanges proposal={p} test={test} />}
                      {!!quotes?.length && (
                        <div className="evidence-chips">
                          {quotes.slice(0, 3).map((quote, index) => (
                            <Link href={questionUrl(id, group?.topic ?? p.topic)} key={index}>
                              “{quote}”
                            </Link>
                          ))}
                        </div>
                      )}
                      {group && (
                        <Link className="small-link" href={questionUrl(id, group.topic)}>
                          View buyer questions →
                        </Link>
                      )}
                    </details>
                    {test && status !== 'fail' && (
                      <Link className="small-link" href={'/experiments/' + encodeURIComponent(test.id)}>
                        View A/B test →
                      </Link>
                    )}
                  </article>
                );
              })}
            </div>
          </section>
        );
      })}
    </>
  );
}
