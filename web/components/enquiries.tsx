'use client';
import { useState } from 'react';
import Link from 'next/link';
import { api } from '@/lib/api';
import { useResource } from '@/lib/use-resource';
import {
  productName,
  productId,
  productUrl,
  topicName,
  questionUrl,
  questions,
  counted,
  buyerQuestionSummary,
  buyers,
  itemKind,
  date,
  rm,
} from '@/lib/format';
import { Badge, Empty, Heading, Loading, Notice } from './ui';

const descriptions: Record<string, string> = {
  product_name_misleading: 'The product name confused them',
  product_description_misleading: 'Buyers wanted more detail about this product',
  bundle_swap: 'Asked to change an item inside a bundle',
  bundle_offer: 'Asked for a deal when buying items together',
  policy_misleading: 'Asked how a store policy works',
  demand_gap: 'Asked for something the store doesn’t sell',
};
export function EnquiryDetail({ id, topic, item }: { id: string; topic?: string; item?: string }) {
  const evidence = useResource(api.buyerQuestions),
    store = useResource(api.store),
    suggestions = useResource(api.suggestions);
  const products = store.data?.products || [],
    p = products.find((p) => p.id === id);
  const groups = (evidence.data?.groups || []).filter((g) => g.productId === id);
  const total = questions(groups),
    itembuyers = buyers(groups);
  const selected = groups.filter((g) => !topic || g.topic === topic);
  const related = p?.components?.length
    ? products.filter((it) => p.components?.includes(it.id))
    : products.filter((it) => it.components?.includes(id));
  const suggestion = suggestions.data?.find(
    (s) =>
      productId(s.proposal) === id &&
      s.verdict?.status !== 'fail' &&
      (!topic || groups.some((g) => g.topic === topic && g.id === s.proposal.triggerId)),
  );
  if (store.data && evidence.data && id !== 'store' && !p && !groups.length) {
    return (
      <>
        <Link className="back" href="/enquiries">
          ← Buyer questions
        </Link>
        <Empty>No questions or product found for this ID.</Empty>
      </>
    );
  }
  return (
    <>
      <div className="crumbs">
        <Link href="/enquiries">Buyer questions</Link>
        <span>›</span>
        <span className="product-name" title={productName(products, id)}>{productName(products, id)}</span>
      </div>
      <Notice errors={[evidence.error, store.error, suggestions.error]} />
      <section className="panel">
        <div className="evidence-head">
          <div>
            <Badge tone={id === 'store' ? 'dark' : p?.components?.length ? 'blue' : 'neutral'}>
              {itemKind(p)}
            </Badge>
            <h1 className="product-name" title={productName(products, id)}>{productName(products, id)}</h1>
            <p className="muted">
              {p
                ? p.id + ' · ' + p.category + ' · ' + rm(p.base_price)
                : id === 'store'
                  ? 'Policies, delivery, and items you don’t sell'
                  : ''}
            </p>
            {p && <Link href={productUrl(id)}>Open product page →</Link>}
          </div>
          <div className="mini-metrics">
            {[
              [total, (groups.some((g) => g.examples) ? 'example' : 'question') + (total === 1 ? '' : 's')],
              [itembuyers ?? '—', itembuyers === 1 ? 'buyer' : 'buyers'],
              [groups.length, groups.length === 1 ? 'topic' : 'topics'],
            ].map(([count, label]) => (
              <div key={label}>
                <b>{count}</b>
                <small>{label}</small>
              </div>
            ))}
          </div>
        </div>
        {!!related.length && (
          <div className="related">
            <span>{p?.components?.length ? 'Items inside' : 'In bundles'}</span>
            {related.map((it) => (
              <Link className="product-name" title={it.name} key={it.id} href={questionUrl(it.id)}>
                {it.id} · {it.name}
              </Link>
            ))}
          </div>
        )}
      </section>
      {suggestion && (
        <section className="callout">
          <strong>
            The AI agent has a suggestion for this{' '}
            {p?.components?.length ? 'bundle' : id === 'store' ? 'store' : 'product'}.
          </strong>
          <p>{suggestion.proposal.hypothesis}</p>
          <Link href={'/suggestions#' + suggestion.proposal.id}>View suggestion</Link>
        </section>
      )}
      <nav className="filters topic-filters" aria-label="Filter by topic">
        <Link className={'pill ' + (!topic ? 'selected' : '')} href={questionUrl(id)}>
          All topics ({total})
        </Link>
        {groups.map((g) => (
          <Link
            className={'pill ' + (topic === g.topic ? 'selected' : '')}
            key={g.id}
            href={questionUrl(id, g.topic)}
          >
            {topicName(g.topic)} ({questions([g])})
          </Link>
        ))}
      </nav>
      {item && (
        <div className="section-head">
          <h2>{item}</h2>
          <Link href={questionUrl(id, topic)}>Show all requested items</Link>
        </div>
      )}
      {!evidence.data && !evidence.error && <Loading />}
      {evidence.data && !selected.length && <Empty>No buyer questions for this selection.</Empty>}
      {selected.map((g) => {
        const msgs = (g.messages || [])
          .filter((m) => !item || m.requestedItem === item)
          .sort((a, b) => b.at.localeCompare(a.at));
        return (
          <section className="panel evidence-panel" key={g.id}>
            <div className="section-head">
              <h2>{topicName(g.topic)}</h2>
              <strong>
                {item ? counted(msgs.length, 'question') + ' · ' + counted(new Set(msgs.map(m => m.customerId)).size, 'buyer') : buyerQuestionSummary([g])}
              </strong>
            </div>
            <p className="muted">{descriptions[g.topic]}</p>
            {msgs.map((m) => (
              <div key={m.id} className="quote-row">
                <span>“{m.text}”</span>
                <small>
                  {m.customerId} · {date(m.at, true)}
                </small>
              </div>
            ))}
            {!item &&
              g.examples?.map((quote, index) => (
                <div className="quote-row" key={index}>
                  “{quote}”
                </div>
              ))}
            {msgs.length === 0 && !g.examples?.length && (
              <Empty>
                {item ? 'No questions for this item.' : 'Question transcripts haven’t been supplied yet.'}
              </Empty>
            )}
          </section>
        );
      })}
    </>
  );
}
export function Enquiries() {
  const evidence = useResource(api.buyerQuestions),
    store = useResource(api.store);
  const [expanded, setExpanded] = useState(false);
  const groups = evidence.data?.groups.filter((g) => g.topic !== 'policy_misleading') ?? [],
    products = store.data?.products || [];
  const categories = [
    {
      title: 'Naming and description unclear',
      desc: 'Products buyers asked to understand better.',
      match: ['product_name_misleading', 'product_description_misleading'],
    },
    {
      title: 'Bundling options',
      desc: 'Requests to swap items or choose different colours in an existing bundle.',
      match: ['bundle_swap'],
    },
    {
      title: 'Single items to bundle',
      desc: 'Bundle requests for products currently sold on their own.',
      match: ['bundle_offer'],
    },
    { title: 'Demand gaps', desc: 'Items buyers asked for that you don’t sell.', match: ['demand_gap'] },
  ];
  const otherTopics = groups.map((g) => g.topic).filter((t) => !categories.some((c) => c.match.includes(t)));
  if (otherTopics.length) categories.push({ title: 'Other questions', desc: '', match: otherTopics });
  return (
    <>
      <div className="question-heading">
        <Heading title="Buyer questions" accented>Browse questions by category.</Heading>
        <Link className="primary" href="/enquiries/all">
          View all questions →
        </Link>
      </div>
      <Notice errors={[evidence.error, store.error]} />
      {!evidence.data && !evidence.error && <Loading />}
      {evidence.data && (
        <div className="category-grid">
          {categories.map((c, i) => {
            const rows = groups
              .filter((g) => c.match.includes(g.topic))
              .sort((a, b) => questions([b]) - questions([a]));
            const entries = rows.flatMap((g) => {
              if (g.topic === 'demand_gap') {
                const items = new Map<string, { questions: number; buyers: Set<string> }>();
                for (const m of g.messages || []) {
                  if (!m.requestedItem) continue;
                  const counts = items.get(m.requestedItem) ?? { questions: 0, buyers: new Set<string>() };
                  counts.questions++;
                  counts.buyers.add(m.customerId);
                  items.set(m.requestedItem, counts);
                }
                if (items.size)
                  return [...items].map(([name, counts]) => ({
                    key: g.id + name,
                    name,
                    counts: counted(counts.questions, 'question') + ' · ' + counted(counts.buyers.size, 'buyer'),
                    desc: '',
                    href: questionUrl(g.productId, g.topic, name),
                  }));
              }
              return [
                {
                  key: g.id,
                  name: productName(products, g.productId),
                  counts: buyerQuestionSummary([g]),
                  desc: i === 0 ? topicName(g.topic) : '',
                  href: questionUrl(g.productId, g.topic),
                },
              ];
            });
            return (
              <section className="panel category" key={c.title}>
                <header className="category-heading">
                  <h2>{c.title}</h2>
                  {c.desc && <p className="section-caption">{c.desc}</p>}
                </header>
                <div className="category-entries">
                  {(i === 0 && !expanded ? entries.slice(0, 4) : entries).map((r) => (
                    <Link className="list-row" key={r.key} href={r.href}>
                      <div>
                        <strong className="product-name" title={r.name}>{r.name}</strong>
                        {r.desc && <small>{r.desc}</small>}
                      </div>
                      <span>{r.counts} ›</span>
                    </Link>
                  ))}
                  {!entries.length && <Empty>No questions yet.</Empty>}
                  {i === 0 && entries.length > 4 && (
                    <button className="text-btn" onClick={() => setExpanded(!expanded)}>
                      {expanded ? 'Show fewer products' : '+ Show ' + (entries.length - 4) + ' more entries'}
                    </button>
                  )}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </>
  );
}
