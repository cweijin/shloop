'use client';
import { useEffect } from 'react';
import Link from 'next/link';
import { api } from '@/lib/api';
import { useResource } from '@/lib/use-resource';
import { productId, productName, questionUrl, suggestionLabel, topicName } from '@/lib/format';
import { PatchChanges } from './patch-changes';
import { Badge, BlockingRules, Empty, Heading, Loading, Notice } from './ui';

export default function Suggestions() {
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
  const groups = [
    ['fail', 'Blocked by your rules'],
    ['pass', 'Validated changes'],
    ['pending', 'Awaiting validation'],
    ['demand', 'Buyer requests'],
  ];
  return (
    <>
      <Heading title="AI suggestions">
        The agent reads every buyer question, counts how many different customers ask the same thing about a
        product, and suggests a change to your store once enough of them ask.
      </Heading>
      <Notice errors={[all.error, store.error, evidence.error, tests.error]} />
      {!all.data && !all.error && <Loading />}
      {all.data?.length === 0 && <Empty>No suggestions yet.</Empty>}
      {groups.map(([status, title]) => {
        const rows = (all.data || []).filter(({ proposal, verdict }) => {
          if (verdict?.status === 'fail' || verdict?.status === 'pass') return verdict.status === status;
          return (proposal.topic === 'demand_gap' ? 'demand' : 'pending') === status;
        });
        if (!rows.length) return null;
        return (
          <section className="list-section" key={status}>
            <h2>
              {title} <span className="count">{rows.length}</span>
            </h2>
            {rows.map((suggestion) => {
              const { proposal: p, verdict } = suggestion;
              const id = productId(p),
                group = evidence.data?.find((g) => g.id === p.triggerId);
              const exp = tests.data?.find((t) => t.proposal.id === p.id);
              return (
                <article id={p.id} className={'panel suggestion suggestion-' + status} key={p.id}>
                  <div className="section-head">
                    <h3>
                      {p.title ||
                        (id === 'store'
                          ? group?.topic === 'demand_gap'
                            ? 'Unmet demand'
                            : 'Whole store'
                          : id + ' · ' + productName(store.data?.products || [], id))}{' '}
                      {group && <Badge tone="blue">{topicName(group.topic)}</Badge>}
                    </h3>
                    {(p.buyerCount ?? group?.count) !== undefined && (
                      <small>{p.buyerCount ?? group?.count} buyers asked</small>
                    )}
                  </div>
                  {status === 'pass' && <Badge tone="blue">{suggestionLabel(suggestion, exp)}</Badge>}
                  <p>{p.hypothesis}</p>
                  <div className="evidence-chips">
                    {(p.evidence ?? group?.messages?.map((m) => m.text) ?? group?.examples ?? [])
                      .slice(0, 3)
                      .map((quote, index) => (
                        <Link href={questionUrl(id, group?.topic)} key={index}>
                          “{quote}”
                        </Link>
                      ))}
                  </div>
                  {(p.change || p.patches.length > 0) && (
                    <div className="suggest-change">
                      <h4>What would change</h4>
                      {p.change && <p>{p.change}</p>}
                      <PatchChanges patches={p.patches} products={store.data?.products || []} />
                    </div>
                  )}
                  {verdict?.status === 'fail' && <BlockingRules verdict={verdict} />}
                  <div className="actions">
                    {exp && verdict?.status !== 'fail' && (
                      <Link href={'/experiments/' + encodeURIComponent(exp.id)}>View A/B test →</Link>
                    )}
                    {group && <Link href={questionUrl(id, group.topic)}>View buyer questions →</Link>}
                  </div>
                </article>
              );
            })}
          </section>
        );
      })}
    </>
  );
}
