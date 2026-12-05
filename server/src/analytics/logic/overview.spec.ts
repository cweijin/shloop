import { expect, it } from 'vitest';
import { fixtures } from '../../contracts/fixture-data.js';
import { buildOverview } from './overview.js';

it('counts merchant shoppers and revenue separately from assigned tests and unassigned simulator visits', () => {
  const live = { ...fixtures.events[0], sessionId: 'live', experimentId: null, arm: null };
  const buy = { ...live, type: 'buy' as const, value: 15, at: '2026-12-01T23:30:00Z' };
  const overview = buildOverview([...fixtures.events, live, buy,
    { ...buy, sessionId: 'sim_neg_1_52_right' }, { ...buy, sessionId: 'labelled', simulated: true }], 2);
  expect(overview).toMatchObject({ revenue: 15, sessions: 1, cvr: 1, questionRate: 0, versions: 2 });
  expect(overview.daily).toEqual([{ date: '2026-12-01', sessions: 1, buyers: 0, revenue: 0 },
    { date: '2026-12-02', sessions: 1, buyers: 1, revenue: 15 }]);
});
