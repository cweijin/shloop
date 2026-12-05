'use client';
import { useState } from 'react';
import Link from 'next/link';
import type { StoreVersion, Experiment } from '@/lib/types';
import { api } from '@/lib/api';
import { experimentStatus } from '@/lib/experiment-status';
import { useResource } from '@/lib/use-resource';
import {
  productId,
  productUrl,
  questionUrl,
  topicName,
  buyerQuestionSummary,
  questions,
  rm,
  date,
  suggestionLabel,
} from '@/lib/format';
import { Badge, Empty, Filters, Heading, Loading, Notice, Search, Status } from './ui';
export { Versions } from './versions';

function promotedProducts(liveId?: string, versions: StoreVersion[] = [], tests: Experiment[] = []) {
  const products = new Set<string>();
  const byId = new Map(versions.map(v => [v.id, v]));
  const byTest = new Map(tests.filter(t => t.status === 'promoted').map(t => [t.id, t]));
  let version = liveId && byId.get(liveId);
  const seen = new Set<string>();
  while (version && !seen.has(version.id)) {
    seen.add(version.id);
    const testId = version.experimentId ?? /^experiment (\S+) promoted$/.exec(version.reason)?.[1];
    const test = testId && byTest.get(testId);
    if (test) {
      products.add(productId(test.proposal));
      for (const patch of version.patches) {
        if (patch.type === 'add_bundle' && typeof patch.payload.id === 'string') products.add(patch.payload.id);
        else if (patch.target.startsWith('product:')) products.add(patch.target.slice('product:'.length));
      }
    }
    version = version.parentId ? byId.get(version.parentId) : undefined;
  }
  return products;
}

export function Products() {
  const store = useResource(api.store),
    evidence = useResource(api.buyerQuestions),
    versions = useResource(api.versions),
    tests = useResource(api.experiments);
  const [search, setSearch] = useState(''),
    [filter, setFilter] = useState('All');
  const products = store.data?.products || [],
    cats = [...new Set(products.map((p) => p.category))];
  const updated = promotedProducts(store.data?.versionId, versions.data, tests.data);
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
      <Notice errors={[store.error, evidence.error, versions.error, tests.error]} />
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
                        <strong className="product-name" title={p.name}>{p.name}</strong>
                        <b>{rm(p.base_price)}</b>
                      </div>
                      <div className="tile-foot">
                        {!!p.components?.length && <Badge>Bundle</Badge>}
                        {running && <Badge tone="blue">● A/B test</Badge>}
                        {updated.has(p.id) && <Badge tone="green">Updated by Shloop</Badge>}
                        {evidence.data && (
                          <small>
                            {buyerQuestionSummary(evidence.data.groups.filter((t) => t.productId === p.id))}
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
    evidence = useResource(api.buyerQuestions),
    versions = useResource(api.versions),
    suggestions = useResource(api.suggestions),
    tests = useResource(api.experiments);
  const products = store.data?.products || [],
    p = products.find((p) => p.id === id);
  const updated = promotedProducts(store.data?.versionId, versions.data, tests.data);
  const groups = (evidence.data?.groups || []).filter((g) => g.productId === id);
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
      <Notice errors={[store.error, evidence.error, versions.error, suggestions.error, tests.error]} />
      {!store.data && !store.error && <Loading />}
      {store.data && !p && <Empty>Product not found.</Empty>}
      {p && (
        <>
          <section className="panel product-hero">
            <Badge tone="blue">{p.category}</Badge> {updated.has(id) && <Badge tone="green">Updated by Shloop</Badge>}
            <div className="title-line">
              <h1 className="product-name" title={p.page.title || p.name}>{p.page.title || p.name}</h1>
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
                  <span className="product-name" title={item.name}>{item.name}</span>
                  <span className="muted">{rm(item.base_price)}</span>
                </Link>
              ))}
              {!linked.length && <Empty>Sold individually.</Empty>}
            </section>
          </div>
          <section className="panel">
            <div className="section-head">
              <div><h2>What buyers ask most</h2>{evidence.data && <small>{buyerQuestionSummary(groups)}</small>}</div>
              <Link href={questionUrl(id)}>See every question →</Link>
            </div>
            <div className="two-col small-gap">
              {groups.map((g) => (
                <Link href={questionUrl(id, g.topic)} key={g.id} className="topic-summary">
                  <b>{questions([g])}</b>
                  <div>
                    <strong>{topicName(g.topic)}</strong>
                    {g.messages?.[0] && <small>“{g.messages[0].text}”</small>}
                  </div>
                </Link>
              ))}
              {evidence.data && !groups.length && <Empty>No questions for this product yet.</Empty>}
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
                    <span className="product-name" title={p.name}>{p.name}</span>
                    <Status status={t.status} />
                  </Link>
                ))}
            </section>
          )}
        </>
      )}
    </>
  );
}
