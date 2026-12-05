'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { experimentStatus } from '@/lib/experiment-status';
import { decisionSummary } from '@/lib/experiment-display';
import { frozenControl } from '@/lib/experiment-control';
import {
  defaultLoop,
  loopGroup,
  loopGroups,
  loopProgress,
  merchantLoops,
  steps,
  triggerThreshold,
  type Loop,
  type Step,
} from '@/lib/agentic-loop';
import { percent, productName, questionUrl, topicName } from '@/lib/format';
import type { StoreView } from '@/lib/types';
import { replayTopic } from '@/lib/simulation';
import { liveUpdates, refreshData, useResource } from '@/lib/use-resource';
import DatasetRun from './dataset-run';
import { PatchChanges } from './patch-changes';
import { Badge, BlockingRules, Heading, Loading, Notice } from './ui';
import styles from './agentic-loop.module.css';

const descriptions: Record<Step, string> = {
  Trigger:
    'Five different buyers asking about the same product and topic start a loop. Each buyer counts once.',
  Diagnose:
    'To choose one fix, the model reviews the page, catalog, store rules, earlier attempts, and buyer conversations.',
  Propose:
    'The model drafts the wording. Code builds the change and sets every price from the catalog and your rules.',
  Validate: 'Code checks your store rules. Passing changes go straight to A/B testing.',
  'A/B test': 'Group A sees the current page. Group B sees the change.',
  'Decide & publish': 'The shared evaluator weighs the measured result and seller guardrails. The store records a version when it publishes a change.',
  Learn: 'The agent saves the outcome and what it learned for the next attempt.',
};

const icons: Record<Step, React.ReactNode> = {
  Trigger: <path d="M2 12h5l3-7 4 14 3-7h5" />,
  Diagnose: (
    <>
      <circle cx="10" cy="10" r="6.5" />
      <path d="m15 15 6 6" />
    </>
  ),
  Propose: <path d="m5 15-1 5 5-1L20 8l-4-4Z M13 7l4 4" />,
  Validate: (
    <>
      <path d="M12 2.5 20 6v6c0 4.5-3.5 7.5-8 9.5C7.5 19.5 4 16.5 4 12V6Z" />
      <path d="m8 12 3 3 5-6" />
    </>
  ),
  'A/B test': <path d="M6 20v-4c0-4 3-5 6-5s6-1 6-5V3 M15 6l3-3 3 3 M6 16V3 M3 6l3-3 3 3" />,
  'Decide & publish': <path d="M4 12l4 4L20 4 M5 18v3h14v-3" />,
  Learn: <path d="M3 5c3-1 6 0 9 2 3-2 6-3 9-2v13c-3-1-6 0-9 2-3-2-6-3-9-2z M12 7v13" />,
};

function snapshotValue<T>(snapshot: PromiseSettledResult<T>): T {
  if (snapshot.status === 'rejected') throw snapshot.reason;
  return snapshot.value;
}

async function loadLoops() {
  // Finish the whole read before retrying, even if one endpoint fails early.
  const [groups, proposals, tests, store, history, issues] = await Promise.allSettled([
    api.topics(),
    api.suggestions(),
    api.experiments(),
    api.store(),
    api.journalAttempts(),
    api.parkedIssues(),
  ]);
  return {
    loops: merchantLoops(snapshotValue(groups), snapshotValue(proposals), snapshotValue(tests),
      history.status === 'fulfilled' ? history.value : [], issues.status === 'fulfilled' ? issues.value : []),
    store: snapshotValue(store),
    warning: history.status === 'rejected' || issues.status === 'rejected' ? 'Some saved loop evidence is unavailable.' : undefined,
  };
}

const stepAngle = (2 * Math.PI) / steps.length;
function ringPoint(index: number) {
  return { x: 180 + 105 * Math.sin(index * stepAngle), y: 155 - 105 * Math.cos(index * stepAngle) };
}
const arcEnd = ringPoint(1);

function LoopDiagram({
  completed,
  selected,
  blocked,
  testStarted,
  onSelect,
}: {
  completed: number;
  selected: Step;
  blocked: boolean;
  testStarted: boolean;
  onSelect: (step: Step) => void;
}) {
  return (
    <div className={styles.diagram} role="group" aria-label="Loop progress">
      <svg className={styles.track} viewBox="0 0 360 310" fill="none" aria-hidden="true">
        {steps.map((step, i) => (
          <g
            key={step}
            transform={`rotate(${(i * 360) / steps.length} 180 155)`}
            className={i < completed ? styles.traveled : undefined}
          >
            <path d={`M180 50 A105 105 0 0 1 ${arcEnd.x} ${arcEnd.y}`} />
            <path d="m176 46 5 4-5 4" transform={`rotate(${180 / steps.length} 180 155)`} />
          </g>
        ))}
      </svg>
      <div className={styles.counter} aria-label={`${completed} of ${steps.length} steps complete`}>
        <strong>
          {completed}
          <span> / {steps.length}</span>
        </strong>
        <small>steps complete</small>
      </div>
      {steps.map((step, i) => {
        const point = ringPoint(i);
        const state =
          i < completed
            ? 'Complete'
            : i > completed
              ? 'Upcoming'
              : blocked
                ? 'Blocked'
                : step === 'A/B test' && !testStarted ? 'Upcoming' : 'Current';
        return (
          <button
            key={step}
            aria-label={step + ', ' + state}
            aria-pressed={selected === step}
            aria-controls="loop-step-detail"
            className={styles.node}
            data-state={state}
            style={{
              left: (point.x / 360) * 100 + '%',
              top: (point.y / 310) * 100 + '%',
            }}
            onClick={() => onSelect(step)}
          >
            <span className={styles.symbol}>
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                {icons[step]}
              </svg>
              {state === 'Complete' && (
                <span className={styles.check} aria-hidden="true">
                  ✓
                </span>
              )}
            </span>
            <span className={styles.nodeLabel}>{step}</span>
          </button>
        );
      })}
    </div>
  );
}

async function controlProducts(key: string) {
  const [experimentId, baseVersion] = JSON.parse(key);
  return frozenControl(experimentId, baseVersion);
}
function ProposalDetail({ loop, store }: { loop: Loop; store: StoreView }) {
  const base = loop.test?.controlVersionId ?? loop.baseVersion;
  const detail = useResource(controlProducts, { id: JSON.stringify([loop.test?.id, base]) });
  const control = detail.data ?? (base === store.versionId ? store.products : undefined);
  return (
    <div className={styles.change}>
      <strong>Proposed change</strong>
      <p>{loop.proposal?.hypothesis}</p>
      {base && <small>Control version · {base}</small>}
      <PatchChanges patches={loop.proposal?.patches ?? []} products={control} beforeLabel="Before" afterLabel="After" />
      <Notice errors={[detail.error]} />
    </div>
  );
}

function AgentChange({ loop, store }: { loop: Loop; store: StoreView }) {
  const [open, setOpen] = useState(false);
  const change = loop.proposal?.patches.map(patch => patch.type === 'update_content'
    ? 'Update ' + patch.payload.field : patch.type.replaceAll('_', ' ')).join(', ');
  const name = productName(store.products, loop.product);
  return (
    <details onToggle={event => setOpen(event.currentTarget.open)}>
      <summary title={name}>{name} · {change} · {loopProgress(loop).label}</summary>
      {open && <ProposalDetail loop={loop} store={store} />}
      {loop.test && <Link href={'/experiments/' + encodeURIComponent(loop.test.id)}>Compare original and proposed versions</Link>}
      {loop.verdict?.status === 'fail' && <BlockingRules verdict={loop.verdict} />}
    </details>
  );
}

function StepDetail({ step, loop, store }: { step: Step; loop?: Loop; store: StoreView }) {
  const { group, proposal, verdict, test } = loop ?? {};
  const count = proposal?.buyerCount ?? group?.count;
  const quote = proposal?.evidence?.[0] ?? group?.messages?.[0]?.text ?? group?.examples?.[0];
  const blocked = verdict?.status === 'fail';
  const measurableDemandPending = loop?.issue?.status === 'not_measurable';
  const passed = !blocked && (verdict?.status === 'pass' || !!test || measurableDemandPending);
  const terminal = !!test && ['promoted', 'demoted', 'held'].includes(test.status);
  return (
    <section className={styles.detail} id="loop-step-detail" aria-labelledby="loop-step-heading">
      <small>
        Step {steps.indexOf(step) + 1} of {steps.length}
      </small>
      <h3 id="loop-step-heading">{step}</h3>
      <p className={styles.description}>{descriptions[step]}</p>
      {step === 'Trigger' && count !== undefined && (
        <div className={styles.fact}>
          <strong>
            {count} distinct {count === 1 ? 'buyer' : 'buyers'}
          </strong>
          <small>Trigger threshold · {triggerThreshold} buyers</small>
        </div>
      )}
      {(step === 'Trigger' || step === 'Diagnose') && (
        <>
          {step === 'Diagnose' && proposal && <p>{proposal.rootCause || proposal.hypothesis}</p>}
          {quote && <blockquote>“{quote}”</blockquote>}
          {group && <Link href={questionUrl(group.productId, group.topic)}>View buyer questions</Link>}
        </>
      )}
      {loop?.issue && <p>{loop.issue.reason || loopProgress(loop).label}
        {loop.issue.failure?.errorClass && ' · ' + loop.issue.failure.errorClass.replaceAll('_', ' ')}</p>}
      {step === 'Propose' && loop && proposal && <ProposalDetail loop={loop} store={store} />}
      {(step === 'Validate' || step === 'A/B test') && blocked && verdict && (
        <BlockingRules verdict={verdict} />
      )}
      {step === 'Validate' && !blocked && (
        <strong>{passed ? 'Passed store rules' : 'Awaiting validation'}</strong>
      )}
      {step === 'Decide & publish' && (
        <>
          {terminal && test ? <>
            <strong>{decisionSummary(test)}</strong>
            <p>{test.status === 'promoted' ? 'The evaluator selected the proposed change.'
              : test.status === 'held' ? 'The original was kept after an inconclusive test.' : 'The evaluator kept the original.'}</p>
            {test.status === 'promoted' && <p>{loop?.lesson?.publishedVersionId
              ? 'Published store version · ' + loop.lesson.publishedVersionId : 'Publication has not been confirmed.'}</p>}
            {test.decision?.reasons.map(reason => <p key={reason}>{reason}</p>)}
          </> : <p>{test?.status === 'model_failed' ? 'The test stopped before a decision was recorded.' : 'Awaiting a final experiment decision.'}</p>}
          <Link href="/products/versions">Version history</Link>
        </>
      )}
      {step === 'Learn' && (
        loop?.lesson?.status === 'model_failed' ? <p>Lesson review failed{loop.lesson.errorClass ? ' · ' + loop.lesson.errorClass.replaceAll('_', ' ') : ''}.</p> :
        loop?.lesson?.reviewPending ? <p>Lesson review pending.</p> :
        loop?.lesson?.takeaway ? <><p>{loop.lesson.takeaway}</p>
          <small>{loop.lesson.model ?? (loop.lesson.reviewedBy === 'metrics' ? 'Measured result' : 'Model ID unavailable')}</small>
        </> : <p>No saved lesson yet.</p>
      )}
      {step === 'A/B test' &&
        !blocked &&
        (test ? (
          <>
            {(test.status === 'model_failed' || experimentStatus(test.status).phase === 'unknown') &&
              <p>{decisionSummary(test)}</p>}
            {test.result && (
              <div className={styles.arms}>
                {[test.result.a, test.result.b].map((arm) => (
                  <div key={arm.arm}>
                    <small>Version {arm.arm}</small>
                    <b>
                      {test.result?.metric === 'questionRate'
                        ? percent(arm.questionRate) + ' asked'
                        : percent(arm.cvr) + ' bought'}
                    </b>
                    <small>{arm.sessions} sessions</small>
                  </div>
                ))}
              </div>
            )}
            {!test.result && test.finished && (
              <div className={styles.arms}>
                {(['A', 'B'] as const).map((arm) => (
                  <div key={arm}>
                    <small>Version {arm}</small>
                    <b>
                      {test.finished?.[arm]}
                      {test.targetPerArm ? ' / ' + test.targetPerArm : ''}
                    </b>
                    <small>finished sessions</small>
                  </div>
                ))}
              </div>
            )}
            <Link href={'/experiments/' + encodeURIComponent(test.id)}>View A/B test</Link>
          </>
        ) : (
          <strong>{measurableDemandPending ? 'Paused before testing' : passed ? 'Validated · awaiting automatic test start' : 'Waiting for validation'}</strong>
        ))}
    </section>
  );
}

function topicAttempts(loops: Loop[], topicId: string) {
  return loops.filter((loop) => loop.proposal && 'topic:' + loop.proposal.triggerId === topicId);
}

export default function AgenticLoop() {
  const { data, error, source } = useResource(loadLoops, liveUpdates);
  const simulation = useResource(api.simulation, liveUpdates);
  const engines = useResource(api.engineBadge);
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState('');
  const [selection, setSelection] = useState<{
    id: string;
    step?: Step;
    knownAttempts?: Set<string>;
  }>();

  const run = simulation.data;
  const running = starting || run?.phase === 'running';

  async function startSimulation() {
    setStarting(true);
    setStartError('');
    try {
      await api.startSimulation();
      setSelection(undefined);
      refreshData();
    } catch {
      setStartError('Could not start the simulation. Try again.');
    } finally {
      setStarting(false);
    }
  }

  function selectLoop(id: string, step?: Step) {
    const knownAttempts = data && id.startsWith('topic:')
      ? new Set(topicAttempts(data.loops, id).map((attempt) => attempt.id))
      : undefined;
    setSelection({ id, step, knownAttempts });
  }

  // A demotion can restore the topic row between polls. Follow the first new attempt
  // even when the topic and its older, completed attempts are all visible together.
  const knownAttempts = selection?.knownAttempts;
  const successor = data && knownAttempts && topicAttempts(data.loops, selection.id)
    .filter((attempt) => !knownAttempts.has(attempt.id))
    .sort((a, b) => (a.proposal?.attempt ?? Infinity) - (b.proposal?.attempt ?? Infinity))[0];
  const chosen = successor ?? data?.loops.find((item) => item.id === selection?.id);
  // Follow the demonstration even when an unrelated blocked loop sorts first.
  const topic = source === 'demo' ? replayTopic : 'thermal_top-product_description_misleading';
  const demoLoops = source === 'demo' && run && run.phase !== 'idle' ? data?.loops
    .filter(item => item.group?.id === topic || item.proposal?.triggerId === topic)
    .sort((a, b) => (b.proposal?.createdAt ?? '').localeCompare(a.proposal?.createdAt ?? '')) : undefined;
  const replayQuestions = source === 'demo' && run?.phase === 'running' && !demoLoops?.[0]?.proposal
    ? demoLoops?.[0]?.group : undefined;
  const loop = chosen ?? demoLoops?.[0] ?? defaultLoop(data?.loops ?? []);
  useEffect(() => {
    if (successor) setSelection({ id: successor.id, step: selection?.step });
  }, [successor, selection?.step]);
  const { completed, label } = loopProgress(loop);
  const current = loop?.test && ['promoted', 'demoted', 'held'].includes(loop.test.status)
    ? 'Decide & publish' : steps[Math.min(completed, steps.length - 1)];
  const selected = chosen || selection?.id === (loop?.id ?? '') ? selection?.step ?? current : current;
  const blocked = loop?.verdict?.status === 'fail' || !!loop?.issue || loop?.lesson?.status === 'model_failed'
    || loop?.test?.status === 'model_failed';
  const count = loop?.proposal?.buyerCount ?? loop?.group?.count;

  return (
    <>
      <div className={styles.pageHeader}>
        <Heading title="Agentic Loop">
          <Badge>{engines.error ? 'Engine status unavailable' : engines.data ?? 'Checking engines…'}</Badge>{' '}
          {source === 'api' && (error ? 'Retrying the connection…' : 'Checking for updates every second')}
        </Heading>
        <div className={styles.headerActions}>
          <Link className="secondary" href="/agentic-loop/history">View loop history</Link>
          {source === 'demo' && <button className={'primary ' + styles.startButton} type="button" disabled={running || !run}
            onClick={startSimulation}>
            <span aria-hidden="true">▶</span>
            {starting ? 'Starting…' : running ? 'Simulation running' : run?.phase === 'complete' ? 'Run again' : 'Start simulation'}
          </button>}
        </div>
      </div>
      {source === 'api' && <DatasetRun trials={data?.loops.flatMap(item => item.test ? [item.test] : [])} />}
      <Notice errors={[error, simulation.error, data?.warning]} />
      {startError && <p className="notice" role="alert">{startError}</p>}
      {source === 'demo' && run && run.phase !== 'idle' && (
        <div className={styles.runStatus} role="status">
          <span className={styles.runIndicator} data-phase={run.phase} aria-hidden="true" />
          <strong>{run.phase === 'failed' ? 'Simulation interrupted' : source === 'demo' ? 'Demo replay'
            : run.phase === 'complete' ? 'Traffic complete' : 'Live simulation'}</strong>
          <span>{run.detail}</span>
          {replayQuestions ? (
            <Link href={questionUrl(replayQuestions.productId, replayQuestions.topic)}>View buyer questions</Link>
          ) : <Link href="/events">View shop events</Link>}
        </div>
      )}
      {source === 'api' && data?.loops.some(item => item.proposal?.patches.length) && (
        <section className={'panel ' + styles.changes} aria-label="Agent changes">
          <h2>Agent changes</h2>
          {data.loops.filter(item => item.proposal?.patches.length).map(item => (
            <AgentChange key={item.id} loop={item} store={data.store} />
          ))}
        </section>
      )}
      {!data && !error && <Loading />}
      {data && (
        <section className={'panel ' + styles.workspace}>
          <header className={styles.header}>
            <div>
              <Badge tone={loop?.test ? experimentStatus(loop.test.status).tone : loop?.verdict?.status === 'fail' ? 'red' : 'neutral'}>{label}</Badge>
              <h2 className="product-name" title={loop && productName(data.store.products, loop.product)}>
                {loop ? productName(data.store.products, loop.product) : 'Waiting for buyer questions'}
              </h2>
              {loop && (
                <div className={styles.context}>
                  {loop.group && <span>{topicName(loop.group.topic)}</span>}
                  {count !== undefined && (
                    <span>
                      {count} distinct {count === 1 ? 'buyer' : 'buyers'}
                    </span>
                  )}
                </div>
              )}
            </div>
            {data.loops.length > 1 && (
              <label className={styles.picker}>
                Choose a loop
                <select
                  value={loop?.id} title={loop && productName(data.store.products, loop.product)}
                  onChange={(e) => selectLoop(e.target.value)}
                >
                  {loopGroups.map(section => {
                    const items = data.loops.filter(item => loopGroup(item) === section);
                    return items.length > 0 && <optgroup key={section} label={section}>
                      {items.map(item => {
                        const name = productName(data.store.products, item.product);
                        return <option key={item.id} value={item.id} title={name}>
                          {name} · {item.group ? topicName(item.group.topic) : loopProgress(item).label}
                          {item.proposal?.attempt && item.proposal.attempt > 1 ? ' · Attempt ' + item.proposal.attempt : ''}
                        </option>;
                      })}
                    </optgroup>;
                  })}
                </select>
              </label>
            )}
          </header>
          <div className={styles.body}>
            <LoopDiagram
              completed={completed}
              selected={selected}
              blocked={!!blocked}
              testStarted={!!loop?.test && experimentStatus(loop.test.status).phase !== 'queued'}
              onSelect={(step) => selectLoop(loop?.id ?? '', step)}
            />
            <div className={styles.review}>
              <StepDetail step={selected} loop={loop} store={data.store} />
            </div>
          </div>
        </section>
      )}
    </>
  );
}
