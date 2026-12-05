import { expect, it } from 'vitest';
import { fixtures } from '../../contracts/fixture-data.js';
import { summarize } from './metrics.js';

it('counts a finished session once and sums its purchases, including RM0 for nonbuyers', () => {
  const events = fixtures.events.filter(e => e.experimentId === 'experiment_1');
  const ask = events.find(e => e.type === 'ask')!;
  const buy = events.find(e => e.type === 'buy')!;
  const arm = summarize([...events, ask, { ...buy, id: 'another_purchase', value: 1.35 },
    { ...ask, sessionId: 'unfinished' }], 'A');
  expect(arm).toEqual({ arm: 'A', sessions: 4, buyers: 1, askers: 4, cvr: 0.25, questionRate: 1, revenue: 81.35 });
  expect(summarize([], 'B')).toEqual({ arm: 'B', sessions: 0, buyers: 0, askers: 0, cvr: 0, questionRate: 0, revenue: 0 });
});
