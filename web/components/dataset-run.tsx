'use client';
import { useState } from 'react';
import { api } from '@/lib/api';
import type { Experiment } from '@/lib/types';
import { liveUpdates, refreshData, useResource } from '@/lib/use-resource';
import styles from './agentic-loop.module.css';

export default function DatasetRun({ trials }: { trials?: Experiment[] }) {
  const { data, error } = useResource(api.datasetRuns, liveUpdates);
  const [choice, setChoice] = useState<{ dataset: string; runId?: string }>();
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState('');
  const run = data?.run;
  const active = run?.phase === 'checking' || run?.phase === 'running';
  const datasets = data?.datasets ?? ['winter_demo'];
  const selected = (!active && choice?.runId === run?.id ? choice?.dataset : undefined)
    ?? run?.dataset ?? (datasets.includes('winter_demo') ? 'winter_demo' : datasets[0]);

  const shoppers = trials && run?.shoppers ? {
    trials: trials.length,
    visits: trials.reduce((total, trial) => total + (trial.finished?.A ?? 0) + (trial.finished?.B ?? 0), 0),
    finished: trials.filter(trial => trial.finishedAt).length,
    promoted: trials.filter(trial => trial.status === 'promoted').length,
  } : run?.shoppers;

  async function start() {
    setStarting(true);
    setStartError('');
    try {
      await api.startDatasetRun(selected);
      refreshData();
    } catch {
      setStartError('Could not start the dataset run. Check the connected API and try again.');
    } finally {
      setStarting(false);
    }
  }

  return (
    <section className={'panel ' + styles.datasetPanel} aria-labelledby="dataset-run-title">
      <div>
        <h2 id="dataset-run-title">Dataset simulation</h2>
        <p>OpenAI tags buyer messages while shoppers test the agent’s proposed changes.</p>
      </div>
      <div className={styles.headerActions}>
        <label className={styles.picker}>Dataset
          <select value={selected} disabled={active || starting || !data}
            onChange={event => setChoice({ dataset: event.target.value, runId: run?.id })}>
            {datasets.map(name => <option key={name} value={name}>{name}</option>)}
          </select>
        </label>
        <button type="button" className="primary" disabled={active || starting || !data || !!error} onClick={start}>
          {starting ? 'Starting…' : active ? 'Simulation running' : 'Run tag + simulation'}
        </button>
      </div>
      {startError && <p role="alert">{startError}</p>}
      {error && <p role="alert">Dataset runner unavailable. Check that the connected server is up to date.</p>}
      {run && <div className={styles.datasetProgress} role="status">
        <strong>{run.dataset} · {run.phase === 'complete' ? 'Complete' : run.phase === 'failed' ? 'Failed' : 'In progress'}</strong>
        <span>{active && run.shoppers?.retryAt
          ? 'Waiting to retry a model stage at ' + new Date(run.shoppers.retryAt).toLocaleTimeString() + '.'
          : active && run.total > 0 && run.processed === run.total ? 'Testing proposals and reviewing outcomes…' : run.detail}</span>
        {run.total > 0 && <span>{run.processed} / {run.total} buyer turns tagged</span>}
        {shoppers && <span>{shoppers.visits} A/B shopper visits · {shoppers.finished} / {shoppers.trials} tests finished · {shoppers.promoted} promoted</span>}
        {active && run.total > 0 && <progress aria-label="Buyer turns tagged" value={run.processed} max={run.total} />}
        {run.hasResults && <a href={api.datasetResultsUrl(run.id)} download>Download results</a>}
      </div>}
    </section>
  );
}
