import { expect, it } from 'vitest';
import { fixtures } from '../../contracts/fixture-data.js';
import { buildOverview } from './overview.js';

it('counts live and experimental sessions including unfinished visits and groups events by day', () => {
  const live = { ...fixtures.events[0], sessionId: 'live', experimentId: null, arm: null };
  const overview = buildOverview([...fixtures.events, live], 2);
  expect(overview).toMatchObject({ revenue: 560, sessions: 13, cvr: 7 / 13, questionRate: 6 / 13, versions: 2 });
  expect(overview.daily[0]).toEqual({ date: '2026-12-01', sessions: 3, buyers: 2, revenue: 160 });
});
