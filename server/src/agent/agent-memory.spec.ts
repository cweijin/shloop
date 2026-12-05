import { appendFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fixtures } from '../contracts/fixture-data.js';
import type { DecisionOutcome, Evaluation, TagResult, VerdictStatus } from '../contracts/index.js';
import { AgentMemory, isRealBuyer } from './agent-memory.js';

let directory: string;
let memory: AgentMemory;
const open = () => new AgentMemory('shop', 1, directory);
const journal = () => join(directory, 'agent', 'shop.jsonl');

function observe(input: string | { id: string; at: string }, arm?: 'A' | 'B', matchedFacts?: string[], customerId?: string, experimentId = 'exp_1',
  topic: TagResult['topic'] = 'product_description_misleading') {
  const { id, at } = typeof input === 'string' ? { id: input, at: fixtures.messages[0].at } : input;
  const message = { ...fixtures.messages[0], id, at, customerId: customerId ?? 'customer_' + id, productId: 'thermal_top', text: 'Question ' + id,
    ...(arm && { experimentId, arm }) };
  const tag: TagResult = { messageId: id, customerId: message.customerId, productId: message.productId,
    topic, confidence: 1 };
  memory.record({ type: 'messages', observations: [{ message, tags: [tag], matchedFacts }] });
}

function tracking(id: string, customerId: string, enquiryId = customerId, at = fixtures.messages[0].at) {
  const message = { ...fixtures.messages[0], productId: 'thermal_top', experimentId: null, arm: null, id, customerId, enquiryId, at };
  memory.record({ type: 'messages', observations: [{ message, matchedFacts: ['warmth'], tags: [{
    messageId: id, customerId, productId: message.productId, topic: 'product_description_misleading', confidence: 1 }] }] });
  return message;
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

  it('keeps every real quote on the first attempt and retry, including held and repeat-customer messages in journal order', () => {
    observe('origin');
    const initial = Array.from({ length: 18 }, (_, i) => 'initial_' + i);
    for (const id of initial) observe(id, undefined, ['care'], 'repeat');
    const { id } = propose();
    expect(memory.attempts.get(id)?.proposal.trigger.messageIds).toEqual(['origin', ...initial]);
    const experimentId = 'exp_1';
    memory.record({ type: 'started', id, experimentId });
    for (let i = 0; i < 25; i++) observe('control_' + i, 'A');
    observe('discarded', 'B');
    observe('held');
    observe('held');
    expect(memory.counter.counts()[0].customers).toBe(2);
    const final = look(2, true, 'hold');
    memory.record({ type: 'outcome', id, lesson: { experimentId, comparison: final.comparison,
      decision: final.decision, at: '2026-12-05T00:00:00Z' } });
    appendFileSync(journal(), '{"type":"messages"');
    memory = open();
    const [retry] = [...memory.ready.values()];
    expect(retry.customers).toBe(3);
    expect(retry.messageIds).toEqual(['origin', ...initial, 'held']);
    expect(memory.counter.counts()[0].customers).toBe(1);
    expect(readFileSync(journal(), 'utf8').endsWith('\n')).toBe(true);
  });

  it('archives held demand from before a promotion and counts buyers from the decision instant on, including after replay', () => {
    const reopen = () => new AgentMemory('shop', 2, directory);
    memory = reopen();
    observe('original_buyer');
    const { id, trigger } = propose();
    const experimentId = 'exp_1';
    memory.record({ type: 'started', id, experimentId });
    const before = '2026-12-04T23:59:59.999Z';
    const at = '2026-12-05T00:00:00Z';
    const after = '2026-12-05T00:00:00.001Z';
    observe({ id: 'before_1', at: before });
    observe({ id: 'after', at: after }, undefined, undefined, 'returning_buyer');
    observe({ id: 'before_2', at: before });
    // This offset timestamp is exactly the decision instant.
    observe({ id: 'boundary', at: '2026-12-05T08:00:00+08:00' }, undefined, undefined, 'returning_buyer');
    tracking('event_simulated', 'sim_3_42', 'sim_3_42', after);
    memory = reopen();
    memory.record({ type: 'outcome', id, lesson: { experimentId, comparison: null, at,
      decision: { outcome: 'promote', reasons: [] } } });
    for (const state of [memory, reopen()]) {
      expect(state.ready.size).toBe(0);
      expect(state.counter.counts()).toMatchObject([{ customers: 1 }]);
      expect(state.realTrigger(trigger)).toMatchObject({ customers: 1, messageIds: ['after', 'boundary'] });
      const attempt = state.attempts.get(id)!;
      expect(attempt.proposal.trigger).toEqual(trigger);
      expect(attempt.prePromotionMessageIds?.map(key => state.messages.get(key)?.message.text))
        .toEqual(['Question before_1', 'Question before_2']);
    }
    memory = reopen();
    observe({ id: 'next_buyer', at: after });
    expect([...memory.ready.values()]).toMatchObject([{ customers: 2, messageIds: ['after', 'boundary', 'next_buyer'] }]);
  });

  it.each(['hold', 'demote'] as const)('recounts earlier held buyers on %s with the original evidence', outcome => {
    const { id } = propose();
    const experimentId = 'exp_1';
    memory.record({ type: 'started', id, experimentId });
    observe({ id: 'held', at: '2026-12-04T23:59:59Z' });
    memory.record({ type: 'outcome', id, lesson: { experimentId, comparison: null, at: '2026-12-05T00:00:00Z',
      decision: { outcome, reasons: [] } } });
    const restored = open();
    expect(restored.counter.counts()).toMatchObject([{ customers: 1 }]);
    expect([...restored.ready.values()]).toMatchObject([{ customers: 2, messageIds: ['origin', 'held'] }]);
    expect(restored.attempts.get(id)?.prePromotionMessageIds).toBeUndefined();
  });

  it('assigns test demand only to its experiment and arm, including before start and after the decision', () => {
    for (let i = 0; i < 7; i++) observe('early_' + i, 'A', ['care', 'care']);
    observe('orphan', 'A', ['size'], 'other', 'exp_other');
    expect(memory.ready.size).toBe(0);
    expect(memory.counter.counts()).toEqual([]);
    const { id } = propose();
    memory.record({ type: 'started', id, experimentId: 'exp_1' });
    observe('treatment', 'B', ['material', 'size']);
    observe('treatment', 'B', ['material', 'size']);
    const final = look(2, true, 'promote');
    memory.record({ type: 'outcome', id, lesson: { experimentId: 'exp_1', comparison: final.comparison,
      decision: final.decision, at: '2026-12-05T00:00:00Z' } });
    observe('late', 'A', ['warmth']);
    memory = open();
    expect(memory.ready.size).toBe(0);
    expect(memory.counter.counts()).toEqual([]);
    const residuals = memory.attempts.get(id)!.residuals!;
    expect(Object.keys(residuals)).toEqual(['exp_1']);
    expect(residuals.exp_1.A).toMatchObject({ count: 8, factCounts: { care: 7, warmth: 1 } });
    expect(residuals.exp_1.B).toMatchObject({ count: 1, factCounts: { material: 1, size: 1 } });
    expect(memory.retryResiduals('exp_1', 'A', 100)).toHaveLength(5);
    expect(memory.retryResiduals('exp_1', 'A').some(s => s.messageId === 'late')).toBe(true);
    expect(memory.attempts.get(id)!.proposal.trigger.messageIds).toEqual(['origin']);
  });

  it('recognizes exact unassigned simulator tracking sessions while keeping similarly named real buyers', () => {
    expect(isRealBuyer(tracking('event_plain', 'sim_1_43'))).toBe(false);
    expect(isRealBuyer(tracking('event_left', 'sim_neg_12_345_left'))).toBe(false);
    expect(isRealBuyer(tracking('event_right', 'sim_100_0_right'))).toBe(false);
    expect(memory.counter.counts()).toEqual([]);
    expect(memory.ready.size).toBe(0);
    expect(isRealBuyer(tracking('direct_message', 'sim_1_43'))).toBe(true);
    expect(isRealBuyer(tracking('event_similar', 'sim_100_0_right_extra'))).toBe(true);
    expect(isRealBuyer(tracking('event_different', 'sim_1_43', 'real_enquiry'))).toBe(true);
    const [trigger] = [...memory.ready.values()];
    expect(trigger.messageIds).toEqual(['direct_message', 'event_similar', 'event_different']);
    expect(trigger.customers).toBe(2);
    memory.record({ type: 'blocked', state: { trigger, status: 'exhausted', reason: 'No alternative.', coveredFacts: [], catalogSignature: 'v0' } });
    tracking('event_unassigned', 'sim_neg_2_9');
    const restored = open();
    expect(restored.messages.size).toBe(7);
    expect(restored.ready.size).toBe(0);
    expect([...restored.blocked.values()][0].trigger.messageIds).toEqual(trigger.messageIds);
  });

  it.each([['timeout', undefined], ['provider_error', 0]])('restores a %s failure without a deadline and preserves its retry budget', (errorClass, retries) => {
    observe('original');
    const trigger = [...memory.ready.values()][0];
    const state = { trigger, status: 'model_failed', coveredFacts: [], catalogSignature: 'a', reason: errorClass, retries,
      failure: { stage: 'planning', status: 'model_failed', by: 'codex_astra', model: 'fixture', latencyMs: 1, errorClass } };
    appendFileSync(journal(), JSON.stringify({ type: 'blocked', state }) + '\n');
    let now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
    try {
      memory = open();
      const firstRetry = new Date(now + 60_000).toISOString();
      expect([...memory.blocked.values()]).toMatchObject([{ retries: 0, nextRetryAt: firstRetry }]);
      now += 45_000;
      memory = open();
      expect([...memory.blocked.values()][0].nextRetryAt).toBe(firstRetry);
      now += 15_000;
      memory.reconsider(() => 'a');
      expect(memory.ready.size).toBe(1);
      memory = open();
      expect(memory.ready.size).toBe(1);
      memory.record({ type: 'retry_started', trigger });
      memory = open();
      expect(memory.ready.size).toBe(0);
      expect([...memory.blocked.values()]).toMatchObject([{ retries: 1, nextRetryAt: new Date(now + 60_000).toISOString() }]);
    } finally { clock.mockRestore(); }
  });

  it('parks exhaustion until a novel real fact or a changed catalog signature reopens the original evidence', () => {
    observe('first', undefined, ['care']);
    const [trigger] = [...memory.ready.values()];
    const state = { trigger, status: 'exhausted' as const, reason: 'No supported alternative.',
      coveredFacts: ['care'], catalogSignature: 'catalog_a' };
    memory.record({ type: 'blocked', state });
    observe('repeat', undefined, ['care']);
    observe('test', 'B', ['warmth']);
    memory.reconsider(() => 'catalog_a');
    memory = new AgentMemory('shop', 5, directory);
    expect(memory.blocked.size).toBe(1);
    expect(memory.ready.size).toBe(0);
    observe('new', undefined, ['warmth']);
    expect([...memory.ready.values()][0]).toMatchObject({ id: trigger.id, messageIds: ['first', 'repeat', 'new'] });
    memory.record({ type: 'blocked', state: { ...state, trigger: [...memory.ready.values()][0], coveredFacts: ['care', 'warmth'] } });
    memory.reconsider(() => 'catalog_b');
    memory.reconsider(() => 'catalog_b');
    memory = open();
    expect(memory.blocked.size).toBe(0);
    expect(memory.attempts.size).toBe(0);
    expect([...memory.ready.values()][0].id).toBe(trigger.id);
    const records = readFileSync(journal(), 'utf8').trim().split('\n').map(line => JSON.parse(line).type);
    expect(records.filter(t => t === 'reopened')).toHaveLength(1);
  });

  it('keeps not_measurable visible until a baseline or buyer evidence change warrants a new forecast', () => {
    observe('first', undefined, ['care']);
    const [trigger] = [...memory.ready.values()];
    memory.record({ type: 'blocked', state: { trigger, status: 'not_measurable', reason: 'No observed baseline.',
      coveredFacts: ['care'], catalogSignature: 'initial' } });
    observe('test_only', 'A', ['material']);
    memory.reconsider(() => 'initial', () => false);
    memory = open();
    expect([...memory.blocked.values()][0].trigger.messageIds).toEqual(['first']);
    expect(memory.ready.size).toBe(0);
    memory.reconsider(() => 'new_catalog', state => state.status === 'not_measurable');
    expect([...open().ready.values()][0]).toMatchObject({ id: trigger.id, messageIds: ['first'] });
    memory.record({ type: 'blocked', state: { trigger, status: 'not_measurable', reason: 'Low coverage.',
      coveredFacts: ['care'], catalogSignature: 'initial' } });
    observe('material', undefined, ['material']);
    expect([...open().ready.values()][0]).toMatchObject({ id: trigger.id, messageIds: ['first', 'material'] });
  });

  it('wakes an exhausted description from a new grounded neutral buyer enquiry without voting', () => {
    const proposal = propose();
    const experimentId = 'exp_1';
    memory.record({ type: 'started', id: proposal.id, experimentId });
    const final = look(2, true, 'hold');
    memory.record({ type: 'outcome', id: proposal.id, lesson: { experimentId, comparison: final.comparison,
      decision: final.decision, at: '2026-12-05T00:00:00Z' } });
    const [trigger] = [...memory.ready.values()];
    memory.record({ type: 'blocked', state: { trigger, status: 'exhausted', reason: 'No alternative.',
      coveredFacts: ['care'], catalogSignature: 'v0' } });
    observe('neutral_test', 'B', ['warmth'], 'sim', experimentId, 'none');
    observe('same', undefined, ['care'], 'second', '', 'none');
    expect(memory.ready.size).toBe(0);
    observe('new', undefined, ['material'], 'third', '', 'none');
    expect(memory.counter.counts()).toEqual([]);
    // Threshold can fire again after release. It must not replace the reopened issue's identity.
    observe('real_actionable', undefined, ['material']);
    const [retry] = [...open().ready.values()];
    expect(retry).toMatchObject({ id: trigger.id, customers: 2, messageIds: ['origin', 'new', 'real_actionable'] });
  });

  it('cannot schedule a pre-upgrade simulated-only issue after restoring its final hold', () => {
    for (let i = 0; i < 8; i++) observe('simulated_' + i, 'A');
    const trigger = { ...fixtures.proposal.proposal.trigger, productId: 'thermal_top',
      topic: 'product_description_misleading' as const, customers: 8, messageIds: ['simulated_1'] };
    const proposal = { ...fixtures.proposal.proposal, trigger };
    const { id } = proposal;
    const experimentId = 'exp_1';
    const result = look(2, true, 'hold');
    const legacy = [{ type: 'attempt', row: { proposal, baseVersion: 'v0', verdict: { proposalId: id, status: 'pass', violations: [] } } },
      { type: 'started', id, experimentId }, { type: 'outcome', id, lesson: { experimentId, decision: result.decision,
        comparison: result.comparison, at: '2026-12-05T00:00:00Z' } }];
    appendFileSync(journal(), legacy.map(row => JSON.stringify(row)).join('\n') + '\n');
    memory = open();
    expect(memory.realTrigger(trigger)).toMatchObject({ customers: 0, messageIds: [] });
    expect(memory.ready.size).toBe(0);
    expect(memory.blocked.size).toBe(0);
    expect(memory.counter.counts()).toEqual([]);
    expect(memory.attempts.get(id)?.lesson?.decision.outcome).toBe('hold');
  });

  it('restores an old empty rejection as an exhausted issue and establishes its missing catalog baseline once', () => {
    observe('real');
    const [trigger] = [...memory.ready.values()];
    const proposal = { ...fixtures.proposal.proposal, trigger, patches: [] };
    const row = { proposal, baseVersion: 'v0', verdict: { proposalId: proposal.id, status: 'fail' as const, violations: ['Exhausted'] } };
    expect(() => memory.record({ type: 'attempt', row })).toThrow('requires a proposed change');
    appendFileSync(journal(), JSON.stringify({ type: 'attempt', row }) + '\n');
    memory = open();
    expect(memory.attempts.size).toBe(0);
    expect([...memory.blocked.values()][0].status).toBe('exhausted');
    memory.reconsider(() => 'first_catalog');
    expect(open().ready.size).toBe(0);
    memory.reconsider(() => 'updated_catalog');
    expect([...open().ready.values()][0].id).toBe(trigger.id);
  });
});
