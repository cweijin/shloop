import { appendFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fixtures } from '../contracts/fixture-data.js';
import type { DecisionOutcome, Evaluation, TagResult, VerdictStatus } from '../contracts/index.js';
import { AgentMemory } from './agent-memory.js';

let directory: string;
let memory: AgentMemory;
const open = () => new AgentMemory('shop', 1, directory);
const journal = () => join(directory, 'agent', 'shop.jsonl');

function observe(id: string, arm?: 'A' | 'B') {
  const message = { ...fixtures.messages[0], id, customerId: 'customer_' + id, productId: 'thermal_top',
    ...(arm && { experimentId: 'exp_1', arm }) };
  const tag: TagResult = { messageId: id, customerId: message.customerId, productId: message.productId,
    topic: 'product_description_misleading', confidence: 1 };
  memory.record({ type: 'messages', observations: [{ message, tags: [tag] }] });
}

function propose(status: VerdictStatus = 'pass') {
  observe('origin');
  const trigger = [...memory.ready.values()][0];
  const proposal = { ...structuredClone(fixtures.proposal.proposal), trigger };
  memory.record({ type: 'attempt', row: { proposal, baseVersion: 'v0', verdict: {
    proposalId: proposal.id, status, violations: [] } } });
  return proposal;
}

function look(number: number, final: boolean, outcome: DecisionOutcome): Evaluation {
  return { look: number, alpha: 0.025, final, decision: { outcome, reasons: ['look ' + number] },
    comparison: structuredClone(fixtures.comparison) };
}

describe('agent journal', () => {
  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'agent-memory-'));
    memory = open();
  });
  afterEach(() => rmSync(directory, { recursive: true, force: true }));

  it('keeps independent snapshots for both looks and schedules a retry only on the final decision', () => {
    const proposal = propose();
    const id = proposal.id;
    const experimentId = 'exp_1';
    memory.record({ type: 'started', id, experimentId });
    const first = look(1, false, 'hold');
    const evidence = structuredClone(first);
    memory.record({ type: 'evaluated', id, experimentId, evaluation: first });
    first.comparison.a.sessions++;
    first.decision.reasons.push('mutation after delivery');
    memory.record({ type: 'evaluated', id, experimentId, evaluation: first });
    const second = look(2, true, 'demote');
    memory.record({ type: 'evaluated', id, experimentId, evaluation: second });
    memory = open();
    const row = memory.attempts.get(id)!;
    expect(row.evaluations).toEqual([{ ...evidence, experimentId }, { ...second, experimentId }]);
    expect(row.lesson).toBeUndefined();
    expect(memory.active.size).toBe(1);
    expect(memory.ready.size).toBe(0);
    const lesson = { experimentId, comparison: second.comparison, decision: second.decision,
      at: '2026-12-05T00:00:00Z', reviewPending: true };
    memory.record({ type: 'outcome', id, lesson });
    memory.record({ type: 'outcome', id, lesson });
    memory = open();
    expect([...memory.ready.values()]).toEqual([proposal.trigger]);
    expect(memory.active.size).toBe(0);
    expect(memory.history(proposal.trigger)[0].lesson?.reviewPending).toBe(true);
    memory.record({ type: 'review', id, takeaway: 'Try a different placement.', by: 'model' });
    expect(open().attempts.get(id)?.lesson).toMatchObject({ takeaway: 'Try a different placement.', reviewedBy: 'model' });
    expect(open().attempts.get(id)?.lesson?.reviewPending).toBeUndefined();
    const types = readFileSync(journal(), 'utf8').trim().split('\n').map(s => JSON.parse(s).type);
    expect(types).toEqual(['messages', 'attempt', 'started', 'evaluated', 'evaluated', 'outcome', 'review']);
  });

  it.each(['fail', 'needs_approval'] as const)('closes a %s proposal without retry, including after restart', status => {
    const proposal = propose(status);
    memory.record({ type: 'started', id: proposal.id, experimentId: 'exp_rejected' });
    memory = open();
    observe('origin');
    expect(memory.messages.size).toBe(1);
    expect(memory.ready.size).toBe(0);
    expect(memory.active.size).toBe(0);
    expect(memory.history(proposal.trigger)[0].experimentId).toBeUndefined();
    observe('fresh');
    expect([...memory.ready.values()][0].id).not.toBe(proposal.trigger.id);
  });

  it('keeps old looks separate when an interrupted trial restarts, and ignores a stale decision', () => {
    const { id } = propose();
    const first = look(1, false, 'hold');
    for (const experimentId of ['exp_1', 'exp_2']) {
      memory.record({ type: 'started', id, experimentId });
      memory.record({ type: 'evaluated', id, experimentId, evaluation: first });
    }
    const lesson = { experimentId: 'exp_1', comparison: first.comparison, decision: first.decision, at: '2026-12-05T00:00:00Z' };
    memory.record({ type: 'outcome', id, lesson });
    const restored = open();
    expect(restored.attempts.get(id)?.evaluations?.map(e => [e.experimentId, e.look])).toEqual([['exp_1', 1], ['exp_2', 1]]);
    expect(restored.ready.size).toBe(0);
    expect(restored.attempts.get(id)?.lesson).toBeUndefined();
  });

  it('restores a historical promotion only with a matching start and final outcome', () => {
    const { id } = propose('needs_approval');
    const experimentId = 'legacy';
    const interim = look(1, true, 'promote');
    const append = (r: object) => appendFileSync(journal(), JSON.stringify(r) + '\n');
    append({ type: 'verdict', id, verdict: { proposalId: id, status: 'pass', violations: [] } });
    append({ type: 'measured', id, measurement: interim });
    expect(open().active.size).toBe(0);
    expect(open().ready.size).toBe(0);
    append({ type: 'started', id, experimentId });
    append({ type: 'outcome', id, lesson: { experimentId, at: '2026-12-05T00:00:00Z',
      decision: interim.decision, comparison: interim.comparison } });
    const restored = open();
    expect(restored.attempts.get(id)?.lesson?.decision.outcome).toBe('promote');
    expect(restored.ready.size).toBe(0);
    expect(restored.active.size).toBe(0);
  });

  it('recovers only whole journal records and keeps retry evidence bounded to the surviving arm', () => {
    const { id } = propose();
    const experimentId = 'exp_1';
    memory.record({ type: 'started', id, experimentId });
    for (let i = 0; i < 25; i++) observe('control_' + i, 'A');
    observe('discarded', 'B');
    const final = look(2, true, 'hold');
    memory.record({ type: 'outcome', id, lesson: { experimentId, comparison: final.comparison,
      decision: final.decision, at: '2026-12-05T00:00:00Z' } });
    appendFileSync(journal(), '{"type":"messages"');
    memory = open();
    const [retry] = [...memory.ready.values()];
    expect(retry.customers).toBe(26);
    expect(retry.messageIds).toHaveLength(12);
    expect(retry.messageIds).not.toContain('discarded');
    expect(readFileSync(journal(), 'utf8').endsWith('\n')).toBe(true);
  });
});
