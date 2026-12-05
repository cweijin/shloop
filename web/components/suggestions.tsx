'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { api } from '@/lib/api';
import { refreshData, useResource } from '@/lib/use-resource';
import { productId, productName, questionUrl, topicName } from '@/lib/format';
import { PatchChanges } from './patch-changes';
import { Badge, Empty, Heading, Loading, Notice } from './ui';

export default function Suggestions() {
  const all = useResource(api.suggestions),
    store = useResource(api.store),
    evidence = useResource(api.topics),
    tests = useResource(api.experiments);
  const [busy, setBusy] = useState(''),
    [message, setMessage] = useState('');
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
  async function approve(id: string) {
    setBusy(id);
    setMessage('');
    try {
      await api.approve(id);
      refreshData();
      setMessage('Suggestion approved.');
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Approval failed.');
    } finally {
      setBusy('');
    }
  }
  const groups = [
    ['needs_approval', 'Needs your approval', 'Review suggestions that need a merchant decision.'],
    [
      'pass',
      'Testing automatically',
      'Validated changes can enter an A/B test. The store updates when a change wins.',
    ],
    ['approved', 'Approved', 'Suggestions you approved for follow-up.'],
    [
      'fail',
      'Blocked by your rules',
      'These suggestions conflict with your rules for prices, claims, or policies.',
    ],
    ['pending', 'Awaiting validation', 'The agent is checking these changes against your store rules.'],
  ];
  return (
    <>
      <Heading title="AI suggestions">
        The agent reads every buyer question, counts how many different customers ask the same thing about a
        product, and suggests a change to your store once enough of them ask.
      </Heading>
      <Notice errors={[all.error, store.error, evidence.error, tests.error]} />
      <div aria-live="polite" className="action-message">
        {message}
      </div>
      {!all.data && !all.error && <Loading />}
      {all.data?.length === 0 && <Empty>No suggestions yet.</Empty>}
      {groups.map(([status, title, caption]) => {
        const rows = (all.data || []).filter(
          (s) => (s.approved ? 'approved' : s.verdict?.status || 'pending') === status,
        );
        if (!rows.length) return null;
        return (
          <section className="list-section" key={status}>
            <h2>
              {title} <span className="count">{rows.length}</span>
            </h2>
            <p className="section-caption">{caption}</p>
            {rows.map(({ proposal: p, verdict }) => {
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
                  {verdict?.violations?.map((v, i) => (
                    <div className="violation" key={i}>
                      {v}
                    </div>
                  ))}
                  <div className="actions">
                    {status === 'needs_approval' && (
                      <button className="primary" disabled={!!busy} onClick={() => approve(p.id)}>
                        {busy === p.id ? 'Approving…' : 'Approve suggestion'}
                      </button>
                    )}
                    {exp && <Link href={'/experiments/' + encodeURIComponent(exp.id)}>View A/B test →</Link>}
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
