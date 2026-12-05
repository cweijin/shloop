'use client';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { api } from '@/lib/api';
import { questionList } from '@/lib/buyer-questions';
import { date, productName, questionUrl, topicName } from '@/lib/format';
import { useResource } from '@/lib/use-resource';
import { Empty, Filters, Heading, Loading, Notice } from './ui';

export default function AllQuestions() {
  const evidence = useResource(api.buyerQuestions),
    store = useResource(api.store);
  const [query, setQuery] = useState(''),
    [scope, setScope] = useState('All');
  const rows = useMemo(() => questionList(evidence.data?.groups ?? []), [evidence.data]);
  const products = store.data?.products ?? [];
  const entryLabel = evidence.data?.examplesOnly ? 'example' : 'message';
  const term = query.trim().toLowerCase();
  const visible = rows.filter((row) =>
    row.groups.some(({ productId, topic }) => {
      const product = products.find((p) => p.id === productId);
      const kind =
        productId === 'store' ? 'Whole store' : product?.components?.length ? 'Bundles' : 'Single items';
      return (
        (scope === 'All' || scope === kind) &&
        [row.text, productId, productName(products, productId), topicName(topic)].some((s) =>
          s.toLowerCase().includes(term),
        )
      );
    }),
  );
  return (
    <>
      <Link className="back" href="/enquiries">
        ← Buyer questions
      </Link>
      <Heading title="All buyer questions">
        {evidence.data?.examplesOnly
          ? 'This server shares up to three example questions per topic.'
          : undefined}
      </Heading>
      <Notice errors={[evidence.error, store.error]} />
      <div className="toolbar">
        <input
          className="search"
          type="search"
          aria-label={`Search ${entryLabel}s`}
          placeholder={`Search ${entryLabel}s or products`}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <Filters
          items={['All', 'Bundles', 'Single items', 'Whole store']}
          selected={scope}
          onSelect={setScope}
          label="Question scope"
        />
      </div>
      {!evidence.data && !evidence.error && <Loading />}
      {evidence.data && (
        <>
          <p className="question-results" role="status">
            {visible.length} {entryLabel}
            {visible.length === 1 ? '' : 's'}
          </p>
          {visible.length ? (
            <ul className="panel all-questions">
              {visible.map((row) => (
                <li key={row.id}>
                  <p>{row.text}</p>
                  <div className="question-context">
                    {row.groups.map((g) => (
                      <Link className="product-name" title={productName(products, g.productId)} key={g.id} href={questionUrl(g.productId, g.topic)}>
                        {productName(products, g.productId)} · {topicName(g.topic)}
                      </Link>
                    ))}
                    {row.at && <time dateTime={row.at}>{date(row.at, true)}</time>}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <Empty>
              {rows.length ? `No ${entryLabel}s match your search or filters.` : `No ${entryLabel}s yet.`}
            </Empty>
          )}
        </>
      )}
    </>
  );
}
