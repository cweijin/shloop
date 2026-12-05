import { expect, it } from 'vitest';
import { fixtures } from '../../contracts/fixture-data.js';
import { finishedPerArm, lookCohort } from './progress.js';

it('counts unique sessions with a buy or leave in each assigned arm', () => {
  const events = fixtures.events.filter(e => e.experimentId === 'experiment_1');
  expect(finishedPerArm([...events, ...events, { ...events[0], sessionId: 'unfinished' },
    { ...events[2], arm: null }])).toEqual({ A: 4, B: 4 });
});

it('freezes each look at its threshold and excludes partial sessions and later records', () => {
  const events = fixtures.events.filter(e => e.experimentId === 'experiment_1');
  const late = { ...events[1], id: 'late_ask' };
  expect(lookCohort([...events, late], 1)).toEqual(events.slice(0, 5));
  expect(lookCohort(events.slice(0, 4), 1)).toEqual([]);
});
