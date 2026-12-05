'use client';
import Link from 'next/link';
import { api } from '@/lib/api';
import { experimentStatus } from '@/lib/experiment-status';
import { decisionSummary, experimentName, promotionIsLive, testType, variantLabel } from '@/lib/experiment-display';
import { useResource } from '@/lib/use-resource';
import { productId, date, rm, percent } from '@/lib/format';
import type { ArmMetrics, Experiment } from '@/lib/types';
import { Badge, Empty, Heading, Loading, Notice, Status } from './ui';

export function Experiments() {
  const tests = useResource(api.experiments),
    store = useResource(api.store);
  return (
    <>
      <Heading title="A/B tests">
        Two versions of a product page or bundle, each shown to half of shoppers. Open a test to compare them.
      </Heading>
      <Notice errors={[tests.error, store.error]} />
      {!tests.data && !tests.error && <Loading />}
      {tests.data &&
        ['Current tests', 'Past tests', 'Unrecognized test status'].map((heading, i) => {
          const rows = (tests.data || []).filter((e) => {
            const phase = experimentStatus(e.status).phase;
            return i === (phase === 'unknown' ? 2 : phase === 'finished' ? 1 : 0);
          });
          if (i === 2 && !rows.length) return null;
          return (
            <section className="list-section" key={heading}>
              <h2>{heading}</h2>
              {rows.map((e) => (
                <Link className="panel test-row" key={e.id} href={'/experiments/' + encodeURIComponent(e.id)}>
                  <div>
                    <strong className="product-name" title={experimentName(e, store.data?.products || [])}>
                      {experimentName(e, store.data?.products || [])}
                    </strong>
                    <small>{testType(e.proposal.patches)}</small>
                    <small>{variantChange(e)}</small>
                  </div>
                  <div className="test-count">
                    <b>{e.buyersPerArm?.A ?? e.finished?.A ?? '—'}</b> vs{' '}
                    <b>{e.buyersPerArm?.B ?? e.finished?.B ?? '—'}</b>
                    <small>{e.buyersPerArm ? 'bought A vs B' : 'finished A vs B'}</small>
                  </div>
                  <div>
                    <Status status={e.status} />
                  </div>
                  <span className="chevron" aria-hidden="true">
                    ›
                  </span>
                </Link>
              ))}
              {!rows.length && <Empty>{i === 0 ? 'No current tests.' : 'No completed tests yet.'}</Empty>}
            </section>
          );
        })}
    </>
  );
}
function variantChange(e: Experiment) {
  if (!e.variants) return e.proposal.change || e.proposal.hypothesis;
  const before = e.variants.A.filter((v) => !e.variants!.B.includes(v)).join(', ');
  const after = e.variants.B.filter((v) => !e.variants!.A.includes(v)).join(', ');
  return [before, after].filter(Boolean).join(' → ') || e.proposal.hypothesis;
}
function Bars({ label, a, b, money = false }: { label: string; a: number; b: number; money?: boolean }) {
  const max = Math.max(a, b, 1);
  return (
    <div className="bar-group">
      <strong>{label}</strong>
      {[a, b].map((value, i) => (
        <div className="bar-row" key={i}>
          <span>{i ? 'B' : 'A'}</span>
          <div className="bar-track">
            <div
              className={i ? 'bar variant-b' : 'bar variant-a'}
              style={{ width: (100 * value) / max + '%' }}
            />
          </div>
          <b>{money ? rm(value) : value}</b>
        </div>
      ))}
    </div>
  );
}
function Arm({
  name,
  metrics,
  lines,
  other,
  controlVersion,
  role,
}: {
  name: 'A' | 'B';
  metrics?: ArmMetrics;
  lines: string[];
  other: string[];
  controlVersion: string;
  role: React.ReactNode;
}) {
  return (
    <section className={'arm arm-' + name}>
      <h2>
        <i />
        Version {name} · {role}
      </h2>
      <div className="arm-items">
        {lines.map((l, i) => (
          <div className="list-row" key={l + i}>
            <span>{l}</span>
            {!other.includes(l) && name === 'B' && <Badge tone="amber">New</Badge>}
          </div>
        ))}
        {!lines.length && (
          <span className="muted">
            {name === 'A' ? 'Store version ' + controlVersion : 'Proposed store page'}
          </span>
        )}
      </div>
      <div className="arm-metrics">
        <div>
          <b>{metrics?.buyers ?? '—'}</b>
          <small>bought</small>
        </div>
        <div>
          <b>{metrics ? rm(metrics.revenue) : '—'}</b>
          <small>revenue</small>
        </div>
        <div>
          <b>{metrics ? percent(metrics.cvr) : '—'}</b>
          <small>{metrics ? 'of ' + metrics.sessions + ' shoppers' : 'conversion rate'}</small>
        </div>
      </div>
    </section>
  );
}
function WinningArmTitle({ test, head }: { test: Experiment; head?: string }) {
  const versions = useResource(api.versions);
  return <>{variantLabel('B', test.status, promotionIsLive(test.id, versions.data, head))}</>;
}
export function ExperimentDetail({ id }: { id: string }) {
  const detail = useResource(api.experiment, { id }),
    store = useResource(api.store);
  const e = detail.data,
    phase = e && experimentStatus(e.status).phase,
    metrics = e?.result,
    idProduct = e ? productId(e.proposal) : '',
    p = (e?.controlProducts ?? store.data?.products)?.find(p => p.id === idProduct);
  const title = e ? experimentName(e, store.data?.products ?? []) : '';
  const saved = !!e?.recordedAt || e?.savedLook !== undefined;
  const lastLook = e?.evaluations?.at(-1);
  const nextTarget = e?.targetPerArm && e.targetPerArm * (phase === 'active' && lastLook && !lastLook.final ? lastLook.look + 1 : 1);
  const finishedCounts = phase === 'finished' ? e?.finished : undefined;
  const progress = e?.finished
    ? Math.min(e.finished.A, e.finished.B)
    : metrics
      ? Math.min(metrics.a.sessions, metrics.b.sessions)
      : undefined;
  return (
    <>
      <Link className="back" href={saved ? '/agentic-loop/history' : '/experiments'}>
        {saved ? '← Loop history' : '← All A/B tests'}
      </Link>
      <Notice errors={[detail.error, store.error]} />
      {e === undefined && !detail.error && <Loading />}
      {e === null && <Empty>A/B test not found.</Empty>}
      {e && (
        <section className="panel test-detail">
          <div className="test-detail-head">
            <div>
              <div className="eyebrow">
                {saved
                  ? e.savedLook !== undefined ? 'Saved A/B evaluation' : 'Saved A/B result'
                  : testType(e.proposal.patches)}
              </div>
              <div className="product-title">
                <h1 className="product-name" title={title}>{title}</h1>
                <span>
                  {idProduct}
                  {p && !saved ? ' · ' + rm(p.base_price) : ''}
                </span>
              </div>
              {e.startedAt && phase !== 'queued' && (
                <p className="muted">
                  {date(e.startedAt)}
                  {phase === 'active' ? ' – now' : ''}
                </p>
              )}
              {e.recordedAt && <p className="muted">Decision recorded {date(e.recordedAt, true)}</p>}
              {e.savedLook !== undefined && <p className="muted">Evaluation {e.savedLook} · {e.decision?.outcome}</p>}
            </div>
            <div className="progress-box">
              {e.status === 'promoted'
                ? <Badge tone="green">Change promoted</Badge>
                : <Status status={e.status} />}
              {finishedCounts && <small>Finished shoppers · A {finishedCounts.A} · B {finishedCounts.B}</small>}
              {!finishedCounts && progress !== undefined && nextTarget && (
                <>
                  <progress max={nextTarget} value={progress} aria-label="Shoppers per version" />
                  <small>
                    {progress} of {nextTarget} finished per version
                  </small>
                </>
              )}
            </div>
          </div>
          <p className="hypothesis">{e.proposal.hypothesis}</p>
          <div className="arm-grid">
            <Arm
              name="A"
              role={variantLabel('A')}
              metrics={metrics?.a}
              lines={e.variants?.A || []}
              other={e.variants?.B || []}
              controlVersion={e.controlVersionId}
            />
            <b className="vs">vs</b>
            <Arm
              name="B"
              role={e.status === 'promoted' ? <WinningArmTitle test={e} head={store.data?.versionId} /> : variantLabel('B', e.status)}
              metrics={metrics?.b}
              lines={e.variants?.B || (e.proposal.change ? [e.proposal.change] : [])}
              other={e.variants?.A || []}
              controlVersion={e.controlVersionId}
            />
          </div>
          {metrics ? (
            <>
              <div className="two-col bars">
                <Bars label="People who bought" a={metrics.a.buyers} b={metrics.b.buyers} />
                <Bars label="Revenue" a={metrics.a.revenue} b={metrics.b.revenue} money />
              </div>
              {metrics.metric.toLowerCase().includes('question') && (
                <div className="list-row">
                  <strong>Question rate · A vs B</strong>
                  <span>
                    {percent(metrics.a.questionRate)} vs {percent(metrics.b.questionRate)}
                  </span>
                </div>
              )}
              <div className="result-note">
                <strong>{decisionSummary(e)}</strong>
                {!!e.decision?.reasons?.length && <details><summary>Recorded decision details</summary>
                  <p>{e.decision.reasons.join(' ')}</p></details>}
              </div>
            </>
          ) : (
            <Empty>{decisionSummary(e)}</Empty>
          )}
        </section>
      )}
    </>
  );
}
