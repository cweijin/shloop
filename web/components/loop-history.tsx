'use client';

import Link from 'next/link';
import { useState } from 'react';
import { loopProgress } from '@/lib/agentic-loop';
import type { HistoryAttempt } from '@/lib/saved-loop-history';
import { api } from '@/lib/api';
import { experimentStatus } from '@/lib/experiment-status';
import { date, productName } from '@/lib/format';
import { useResource } from '@/lib/use-resource';
import { PatchChanges } from './patch-changes';
import { Badge, BlockingRules, Empty, Heading, Loading, Notice } from './ui';
import styles from './loop-history.module.css';

const monthName = new Intl.DateTimeFormat('en-GB', {
  month: 'long',
  year: 'numeric',
  timeZone: 'Asia/Kuala_Lumpur',
});

async function loadHistory() {
  const [history, store] = await Promise.all([api.loopHistory(), api.store()]);
  const attempts = history.attempts.filter(({ proposal }) => Number.isFinite(Date.parse(proposal.createdAt)));
  attempts.sort((a, b) => Date.parse(b.proposal.createdAt) - Date.parse(a.proposal.createdAt));
  const months = new Map<string, HistoryAttempt[]>();
  for (const attempt of attempts) {
    const month = monthName.format(Date.parse(attempt.proposal.createdAt));
    const entries = months.get(month);
    if (entries) entries.push(attempt);
    else months.set(month, [attempt]);
  }
  return { months, products: store.products, sessionOnly: history.sessionOnly };
}

function AttemptRow({ attempt, product }: { attempt: HistoryAttempt; product: string }) {
  const { proposal, verdict, test } = attempt;
  const blocked = verdict?.status === 'fail';
  const tone = blocked ? 'red' : test ? experimentStatus(test.status).tone : 'neutral';
  const outcome = attempt.awaitingRecordedOutcome ? 'Awaiting recorded outcome'
    : test?.status === 'promoted' ? 'Change promoted' : loopProgress(attempt).label;
  const summary = proposal.change || proposal.hypothesis;
  const diagnosis = proposal.rootCause || proposal.hypothesis;
  const approvalRequired = verdict?.status === 'needs_approval';
  return (
    <li>
      <details className={styles.attempt}>
        <summary>
          <time dateTime={proposal.createdAt}>{date(proposal.createdAt, true)}</time>
          <span className={styles.summaryText}>
            <strong className="product-name" title={product}>{product}</strong>
            <span>{summary}</span>
          </span>
          <Badge tone={tone}>{approvalRequired && !test ? 'Approval required' : outcome}</Badge>
        </summary>
        <div className={styles.details}>
          {proposal.attempt !== undefined && <strong>Attempt {proposal.attempt}</strong>}
          {proposal.buyerCount !== undefined && (
            <p>{proposal.buyerCount} distinct {proposal.buyerCount === 1 ? 'buyer' : 'buyers'} at the trigger</p>
          )}
          {diagnosis && diagnosis !== summary && <p>{diagnosis}</p>}
          {proposal.evidence?.[0] && <blockquote>“{proposal.evidence[0]}”</blockquote>}
          <PatchChanges patches={proposal.patches} />
          {blocked && <BlockingRules verdict={verdict} />}
          {approvalRequired && <BlockingRules verdict={verdict} title="Approval required at validation" />}
          {verdict?.status === 'pass' && <p>Passed store rules</p>}
          {test?.decision?.reasons.map((reason) => <p key={reason}>{reason}</p>)}
          {test && <Link href={'/experiments/' + encodeURIComponent(test.id)}>View A/B test</Link>}
        </div>
      </details>
    </li>
  );
}

export default function LoopHistory() {
  const { data, error } = useResource(loadHistory);
  const [chosenMonth, setChosenMonth] = useState('');
  const thisMonth = monthName.format(Date.now());
  const months = [...new Set([thisMonth, ...(data?.months.keys() ?? [])])];
  const month = months.includes(chosenMonth) ? chosenMonth : thisMonth;
  const entries = data?.months.get(month) ?? [];

  return (
    <>
      <nav className="crumbs" aria-label="Breadcrumb">
        <Link href="/agentic-loop">← Agentic Loop</Link>
      </nav>
      <Heading title="Loop history">Browse attempts by the month they were proposed, in Malaysia time.</Heading>
      <Notice errors={[error]} />
      {data?.sessionOnly && <p className="notice">This server keeps loop history for its current session only.</p>}
      {!data && !error && <Loading />}
      {data && (
        <section className={'panel ' + styles.history} aria-label="Recorded loops">
          <div className={styles.filters}>
            <label>
              Month
              <select value={month} onChange={(event) => setChosenMonth(event.target.value)}>
                {months.map((name) => <option key={name}>{name}</option>)}
              </select>
            </label>
            <small role="status">{entries.length} {entries.length === 1 ? 'attempt' : 'attempts'}</small>
          </div>
          {entries.length ? (
            <ol className={styles.list} aria-label={month + ' loop attempts'}>
              {entries.map((attempt) => (
                <AttemptRow key={attempt.id} attempt={attempt} product={productName(data.products, attempt.product)} />
              ))}
            </ol>
          ) : (
            <div className={styles.empty}>
              <Empty>No loop attempts were recorded in {month}.</Empty>
              {months.length > 1 && (
                <button className="text-btn" onClick={() => setChosenMonth(months[1])}>
                  View {months[1]}
                </button>
              )}
            </div>
          )}
        </section>
      )}
    </>
  );
}
