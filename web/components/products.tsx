'use client';
import { useState } from 'react';
import Link from 'next/link';
import { api } from '@/lib/api';
import { experimentStatus } from '@/lib/experiment-status';
import { useResource, refreshData } from '@/lib/use-resource';
import {
  productId,
  productUrl,
  questionUrl,
  topicName,
  questions,
  rm,
  date,
  suggestionLabel,
} from '@/lib/format';
import { Badge, Empty, Filters, Heading, Loading, Notice, Search } from './ui';
import type { Patch } from '@/lib/types';

export function Products() {
  const store = useResource(api.store),
    topics = useResource(api.topics),
    tests = useResource(api.experiments);
  const [search, setSearch] = useState(''),
    [filter, setFilter] = useState('All');
  const products = store.data?.products || [],
    cats = [...new Set(products.map((p) => p.category))];
  const visible = products.filter(
    (p) =>
      (filter === 'All' || filter === p.category) &&
      (p.name + ' ' + p.id).toLowerCase().includes(search.trim().toLowerCase()),
  );
  return (
    <>
      <div className="title-line">
        <Heading title="Products">
          {products.length} products · open one to see its details, questions and tests
        </Heading>
        <Link className="small-link" href="/products/versions">
          Version history
        </Link>
      </div>
      <Notice errors={[store.error, topics.error, tests.error]} />
      <div className="toolbar stacked">
        <Search value={search} onChange={setSearch} />
        <Filters label="Product categories" items={['All', ...cats]} selected={filter} onSelect={setFilter} />
      </div>
      {!store.data && !store.error && <Loading />}
      {store.data && !visible.length && <Empty>No products match your search.</Empty>}
      {cats.map((c) => {
        const group = visible.filter((p) => p.category === c);
        return (
          group.length > 0 && (
            <section className="catalog-section" key={c}>
              <h2 className="eyebrow">{c}</h2>
              <div className="product-grid">
                {group.map((p) => {
                  const running = tests.data?.some(
                    (e) => experimentStatus(e.status).phase === 'active' && productId(e.proposal) === p.id,
                  );
                  return (
                    <Link className="panel product-tile" key={p.id} href={productUrl(p.id)}>
                      <div className="tile-head">
                        <strong>{p.name}</strong>
                        <b>{rm(p.base_price)}</b>
                      </div>
                      <div className="tile-foot">
                        {!!p.components?.length && <Badge>Bundle</Badge>}
                        {running && <Badge tone="blue">● A/B test</Badge>}
                        {topics.data && (
                          <small>
                            {questions(topics.data.filter((t) => t.productId === p.id))} questions
                          </small>
                        )}
                      </div>
                    </Link>
                  );
                })}
              </div>
            </section>
          )
        );
      })}
    </>
  );
}

export function ProductDetail({ id }: { id: string }) {
  const store = useResource(api.store),
    topics = useResource(api.topics),
    suggestions = useResource(api.suggestions),
    tests = useResource(api.experiments);
  const products = store.data?.products || [],
    p = products.find((p) => p.id === id);
  const groups = (topics.data || []).filter((g) => g.productId === id);
  const suggestion = suggestions.data?.find(
    (s) => productId(s.proposal) === id && s.verdict?.status !== 'fail',
  );
  const linked = p?.components?.length
    ? products.filter((item) => p.components?.includes(item.id))
    : products.filter((item) => item.components?.includes(id));
  return (
    <>
      <Link className="back" href="/products">
        ← All products
      </Link>
      <Notice errors={[store.error, topics.error, suggestions.error, tests.error]} />
      {!store.data && !store.error && <Loading />}
      {store.data && !p && <Empty>Product not found.</Empty>}
      {p && (
        <>
          <section className="panel product-hero">
            <Badge tone="blue">{p.category}</Badge>
            <div className="title-line">
              <h1>{p.page.title || p.name}</h1>
              <strong>{rm(p.base_price)}</strong>
            </div>
            <p>{p.page.description}</p>
            <small>{p.id} · active</small>
          </section>
          {suggestion && (
            <section className="callout">
              <strong>AI suggestion</strong>{' '}
              <Badge tone="blue">
                {suggestionLabel(
                  suggestion,
                  tests.data?.find((test) => test.proposal.id === suggestion.proposal.id),
                )}
              </Badge>
              <p>{suggestion.proposal.hypothesis}</p>
              <Link href={'/suggestions#' + suggestion.proposal.id}>View suggestion</Link>
            </section>
          )}
          <div className="two-col">
            <section className="panel">
              <h2>Options buyers choose</h2>
              {p.page.option_groups.map((g) => (
                <div className="option-group" key={g.name}>
                  <strong>{g.name}</strong>
                  <div className="chips">
                    {g.options.map((v) => (
                      <span key={v}>{v}</span>
                    ))}
                  </div>
                </div>
              ))}
              {!p.page.option_groups.length && <Empty>No selectable options.</Empty>}
            </section>
            <section className="panel">
              <h2>{p.components?.length ? 'Items in this bundle' : 'Also sold in bundles'}</h2>
              {linked.map((item) => (
                <Link className="list-row" key={item.id} href={productUrl(item.id)}>
                  {item.name}
                  <span className="muted">{rm(item.base_price)}</span>
                </Link>
              ))}
              {!linked.length && <Empty>Sold individually.</Empty>}
            </section>
          </div>
          <section className="panel">
            <div className="section-head">
              <h2>What buyers ask most</h2>
              <Link href={questionUrl(id)}>See every question →</Link>
            </div>
            <div className="two-col small-gap">
              {groups.map((g) => (
                <Link href={questionUrl(id, g.topic)} key={g.id} className="topic-summary">
                  <b>{g.count}</b>
                  <div>
                    <strong>{topicName(g.topic)}</strong>
                    {g.messages?.[0] && <small>“{g.messages[0].text}”</small>}
                  </div>
                </Link>
              ))}
              {topics.data && !groups.length && <Empty>No questions for this product yet.</Empty>}
            </div>
          </section>
          {!!p.page.faq.length && (
            <section className="panel">
              <h2>Product FAQ</h2>
              {p.page.faq.map((f) => (
                <details key={f.question}>
                  <summary>{f.question}</summary>
                  <p>{f.answer}</p>
                </details>
              ))}
            </section>
          )}
          {tests.data?.some((t) => productId(t.proposal) === id) && (
            <section className="panel">
              <h2>A/B tests</h2>
              {tests.data
                .filter((t) => productId(t.proposal) === id)
                .map((t) => (
                  <Link className="list-row" key={t.id} href={'/experiments/' + encodeURIComponent(t.id)}>
                    {p.name}
                    <span>{t.status} ›</span>
                  </Link>
                ))}
            </section>
          )}
        </>
      )}
    </>
  );
}

function describePatch(p: Patch) {
  const fields = Object.entries(p.payload).map(
    ([key, val]) =>
      key.replaceAll('_', ' ') + ': ' + (typeof val === 'object' ? JSON.stringify(val) : String(val)),
  );
  return fields.join(' · ');
}
export function Versions() {
  const versions = useResource(api.versions),
    store = useResource(api.store);
  const [confirm, setConfirm] = useState(''),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState('');
  async function restore(id: string) {
    setBusy(true);
    setMessage('');
    try {
      await api.rollback(id);
      refreshData();
      setMessage('Restored the catalog from ' + id + '.');
      setConfirm('');
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Restore failed.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Link href="/products" className="back">
        ← All products
      </Link>
      <Heading title="Store version history">
        Catalog changes, their source versions, and the version buyers see.
      </Heading>
      <Notice errors={[versions.error, store.error]} />
      <p role="status" className="action-message">
        {message}
      </p>
      {!versions.data && !versions.error && <Loading />}
      {versions.data?.length === 0 && <Empty>No recorded versions.</Empty>}
      {versions.data?.map((v) => (
        <section className="panel version" key={v.id}>
          <div className="section-head">
            <h2>
              {v.id} {v.id === store.data?.versionId && <Badge tone="green">Live</Badge>}
            </h2>
            {v.createdAt && <small>{date(v.createdAt, true)}</small>}
          </div>
          <p>{v.reason}</p>
          {v.parentId && <small>Previous version · {v.parentId}</small>}
          {v.patches.map((p) => (
            <div className="patch" key={p.id}>
              <strong>
                {p.type.replaceAll('_', ' ')} · {p.target}
              </strong>
              <p>{describePatch(p)}</p>
            </div>
          ))}
          {store.data &&
            v.id !== store.data.versionId &&
            (confirm === v.id ? (
              <div className="confirm">
                <strong>Restore this catalog version for buyers?</strong>
                <button disabled={busy} className="primary" onClick={() => restore(v.id)}>
                  {busy ? 'Restoring…' : 'Confirm restore'}
                </button>
                <button disabled={busy} className="secondary" onClick={() => setConfirm('')}>
                  Cancel
                </button>
              </div>
            ) : (
              <button className="secondary" disabled={busy} onClick={() => setConfirm(v.id)}>
                Restore this version
              </button>
            ))}
        </section>
      ))}
    </>
  );
}
