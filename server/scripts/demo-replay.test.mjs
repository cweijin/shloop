import assert from 'node:assert/strict';
import { test } from 'node:test';
import { importReplayTraffic } from './demo-replay.mjs';

const file = new URL('../../data/replay/winter_demo/events.jsonl', import.meta.url);
test('seeds the entire winter sales history once without importing the questions again', async () => {
  const rows = [];
  const count = await importReplayTraffic(file, async (path, events) => {
    assert.equal(path, '/tracking/events');
    assert.ok(events.length <= 250);
    rows.push(...events);
    return { accepted: events, rejected: [] };
  });
  assert.equal(count, 2859);
  assert.equal(rows.some(e => 'id' in e || e.type === 'ask'), false);
  assert.equal(rows.filter(e => e.type === 'buy').length, 108);
  assert.equal(rows.reduce((sum, e) => sum + e.value, 0), 8312);
  assert.equal(new Set(rows.map(e => e.sessionId)).size, 992);
});
test('stops and reports a rejected chunk', async () => {
  await assert.rejects(importReplayTraffic(file, async () => ({ accepted: [], rejected: [{}] })), /full historical event batch/);
});
