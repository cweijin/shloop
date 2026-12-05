import { expect, it, vi } from 'vitest';
import { simulateTrials, type Trial } from './simulate.js';

function trial(id: string, productId: string, target = 5): Trial {
  return { id, status: 'running', finished: { A: 0, B: 0 }, target,
    proposal: { patches: [{ type: 'update_content', productId }] } } as Trial;
}

function trialApi(trials: Trial[]) {
  return async <T>(path: string) => (path === '/experiments' ? trials :
    path === '/agent/messages' || path === '/agent/issues' ? [] : trials.find(t => path === '/experiments/' + t.id)) as T;
}

it('waits for a scheduled retry after intake and sends shoppers to the resulting trial', async () => {
  const trials: Trial[] = [];
  const deadline = new Date(Date.now() + 60_000).toISOString();
  let due = false;
  const request = async <T>(path: string): Promise<T> => {
    if (path === '/agent/issues') return [
      { status: 'model_failed' }, ...(!due ? [{ status: 'model_failed', nextRetryAt: deadline }] : []),
    ] as T;
    if (path === '/agent/messages' && due && !trials.length) trials.push(trial('recovered', 'set'));
    return trialApi(trials)<T>(path);
  };
  const wait = vi.fn(async (_ms?: number) => { due = true; });
  const progress = vi.fn();
  const results = await simulateTrials(request, () => true, async test => {
    test.status = 'promoted'; test.finishedAt = deadline;
    return 10;
  }, progress, wait);
  expect(progress).toHaveBeenCalledWith(expect.objectContaining({ retryAt: deadline }));
  expect(wait.mock.calls[0]?.[0]).toBeGreaterThan(50_000);
  expect(results).toMatchObject([{ id: 'recovered', status: 'promoted' }]);
});

it('starts test shoppers while intake is open and drains the next trial before finishing', async () => {
  const trials = [trial('first', 'top')];
  const stages: string[] = [];
  let done = false;
  const result = await simulateTrials(trialApi(trials), () => done, async (test, product, buyers) => {
    stages.push(product + '/' + (done ? 'after intake' : 'during intake'));
    test.status = 'held'; test.finishedAt = '2026-12-05T00:00:00Z';
    if (!done) { trials.push(trial('second', 'socks')); done = true; }
    return 2 * buyers;
  }, vi.fn());
  expect(stages).toEqual(['top/during intake', 'socks/after intake']);
  expect(result).toHaveLength(2);
});

it('feeds a newly admitted trial while another batch is in flight and rotates a third into the first free slot', async () => {
  const a = trial('a', 'top', 30), b = trial('b', 'socks', 30), c = trial('c', 'hat', 30);
  const trials = [a, b, c];
  b.status = c.status = 'queued';
  const starts: string[] = [], seeds = new Set<number>(), active = new Set<string>();
  const progress = vi.fn();
  let releaseFirst!: () => void;
  const first = new Promise<void>(resolve => { releaseFirst = resolve; });
  await simulateTrials(trialApi(trials), () => true, async (test, _product, buyers, seed) => {
    expect(test.status).toBe('running');
    expect(active.has(test.id)).toBe(false);
    expect(active.size).toBeLessThan(2);
    expect(seeds.has(seed)).toBe(false);
    seeds.add(seed);
    active.add(test.id);
    starts.push(test.id + '/' + buyers);
    if (test === a && test.finished.A === 0) {
      b.status = 'running';
      await first;
    }
    if (test === b && test.finished.A === 0) c.status = 'running';
    if (test === c) releaseFirst();
    test.finished.A += buyers;
    test.finished.B += buyers;
    if (test.finished.A === test.target) {
      test.status = 'held'; test.finishedAt = new Date().toISOString();
    }
    active.delete(test.id);
    return 2 * buyers;
  }, progress, () => new Promise(resolve => setTimeout(resolve, 1)));
  expect(starts.slice(0, 3)).toEqual(['a/25', 'b/25', 'c/25']);
  expect(starts.slice(3).sort()).toEqual(['a/5', 'b/5', 'c/5']);
  expect(progress).toHaveBeenLastCalledWith({ visits: 180, trials: 3, finished: 3, promoted: 0 });
});

it('releases the failed model slot and finishes independent shopper traffic', async () => {
  const trials = [trial('broken', 'top'), trial('healthy', 'socks')];
  const result = await simulateTrials(trialApi(trials), () => true, async (t, _product, buyers) => {
    if (t.id === 'broken') {
      t.status = 'model_failed';
      throw new Error('judgment failed');
    }
    t.status = 'promoted'; t.finishedAt = new Date().toISOString();
    return 2 * buyers;
  }, vi.fn());
  expect(result.map(t => t.status)).toEqual(['model_failed', 'promoted']);
});
