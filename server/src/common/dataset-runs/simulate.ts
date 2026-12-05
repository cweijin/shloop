import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import type { Experiment } from '../../contracts/index.js';
import { RunError, type DatasetRequest } from './replay.js';

const execute = promisify(execFile);
const parallelTrials = 2;
const pairsPerBatch = 25;
export type Trial = Omit<Experiment, 'status'> & { status: Experiment['status'] | 'model_failed' };
export type ShopperProgress = { visits: number; trials: number; finished: number; promoted: number; retryAt?: string };
type Cohort = (trial: Trial, product: string, buyers: number, seed: number) => Promise<number>;

export async function shopperCohort(origin: string, product: string, buyers: number, seed: number, mix: string, twins = true, experimentId?: string) {
  const args = ['--import', 'tsx', 'scripts/simulate.ts', '--api', origin, '--product', product,
    '--buyers', String(buyers), '--seed', String(seed), '--batch', String(pairsPerBatch), '--mix', mix];
  if (twins) args.push('--twins');
  if (experimentId) args.push('--experiment', experimentId);
  const { stdout } = await execute(process.execPath, args, {
    cwd: resolve(import.meta.dirname, '../../..'), timeout: 1_800_000, maxBuffer: 128_000,
  });
  return (JSON.parse(stdout) as { visits: number }).visits;
}

async function visitTrial(trial: Trial, request: DatasetRequest, cohort: Cohort) {
  const patch = trial.proposal.patches[0];
  const product = patch.type === 'add_bundle' ? patch.payload.items[0].productId : patch.productId;
  const finished = Math.min(trial.finished.A, trial.finished.B);
  const buyers = Math.min(pairsPerBatch, trial.target - finished % trial.target);
  const seed = createHash('sha256').update(trial.id + '/' + finished).digest().readUIntBE(0, 6);
  const path = '/experiments/' + trial.id;
  let visits: number;
  try { visits = await cohort(trial, product, buyers, seed); }
  catch {
    const current = await request<Trial>(path);
    if (current.status === 'model_failed' || current.finishedAt) return 0;
    throw new RunError('Shopper traffic stopped during A/B test ' + trial.id + '.');
  }
  const after = await request<Trial>(path);
  if (after.status === 'running' && Math.min(after.finished.A, after.finished.B) <= finished) {
    throw new RunError('Shoppers could not reach both arms of A/B test ' + trial.id + '.');
  }
  return visits;
}

export async function simulateTrials(request: DatasetRequest, intakeDone: () => boolean,
  cohort: Cohort,
  publish: (status: ShopperProgress) => void, wait = (ms = 500) => delay(ms)) {
  let visits = 0;
  let turn = 0;
  const lastServed = new Map<string, number>();
  type Batch = { id: string; visits: number } | { id: string; error: unknown };
  const active = new Map<string, Promise<Batch>>();
  try {
    for (;;) {
      // Observe intake completion before reading trials so a just-enrolled trial is never missed.
      const drained = intakeDone();
      let trials = await request<Trial[]>('/experiments');
      if (drained && !active.size && !trials.some(t => t.status === 'running')) {
        // A pending lesson can enroll another trial. Let other live trials receive traffic first.
        await request('/agent/messages', []);
        trials = await request<Trial[]>('/experiments');
      }
      const progress = { visits, trials: trials.length, finished: trials.filter(t => t.finishedAt).length,
        promoted: trials.filter(t => t.status === 'promoted').length };
      publish(progress);
      // The A/B service admits disjoint audiences. Rotate only the tests it has admitted.
      const ready = trials.filter(t => t.status === 'running' && !active.has(t.id))
        .sort((a, b) => (lastServed.get(a.id) ?? 0) - (lastServed.get(b.id) ?? 0));
      for (const trial of ready.slice(0, parallelTrials - active.size)) {
        lastServed.set(trial.id, ++turn);
        active.set(trial.id, visitTrial(trial, request, cohort).then(
          visits => ({ id: trial.id, visits }), error => ({ id: trial.id, error })));
      }
      if (!active.size && drained && !trials.some(t => t.status === 'evaluating')) {
        if (trials.some(t => t.status === 'queued')) {
          throw new RunError('Queued A/B tests could not start. Open A/B tests to inspect the run.');
        }
        // A failed plan or seller check can still enroll a trial after its cooldown.
        const issues = await request<{ status: string; nextRetryAt?: string }[]>('/agent/issues');
        const deadlines = issues.filter(i => i.status === 'model_failed')
          .map(i => Date.parse(i.nextRetryAt ?? '')).filter(Number.isFinite);
        if (!deadlines.length) return trials;
        const next = Math.min(...deadlines);
        publish({ ...progress, retryAt: new Date(next).toISOString() });
        await wait(Math.max(1, next - Date.now() + 1));
        publish(progress);
        continue;
      }
      // While a slot is free, poll for new trials even if the first batch is still judging pages.
      const pending: Promise<Batch | void>[] = [...active.values()];
      if (active.size < parallelTrials) pending.push(wait());
      const done = await Promise.race(pending);
      if (!done) continue;
      active.delete(done.id);
      if ('error' in done) throw done.error;
      visits += done.visits;
    }
  } finally {
    await Promise.all(active.values());
  }
}
