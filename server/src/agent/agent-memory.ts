import { appendFileSync, existsSync, mkdirSync, readFileSync, truncateSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { Arm, Comparison, Decision, Evaluation, Message, Proposal, TagResult, Trigger, Verdict } from '../contracts/index.js';
import { issueKey, TriggerCounter } from './logic/trigger.js';

export interface Lesson {
  experimentId: string;
  decision: Decision;
  comparison: Comparison | null;
  at: string;
  controlVersionId?: string;
  publishedVersionId?: string;
  target?: number;
  finished?: { A: number; B: number };
  improvement?: number;
  takeaway?: string;
  reviewedBy?: 'model' | 'metrics' | 'metrics_after_error';
  reviewPending?: boolean;
}

export interface Attempt {
  proposal: Proposal;
  verdict: Verdict;
  baseVersion: string;
  experimentId?: string;
  planner?: 'model' | 'catalog' | 'catalog_after_error';
  evaluations?: (Evaluation & { experimentId: string })[];
  lesson?: Lesson;
}

interface Observation { message: Message; tags: TagResult[] }
export type QuestionSource = 'all' | 'buyers' | 'tests';
interface IndexedObservation extends Observation { allCount: number; buyerCount: number }
type Change =
  | { type: 'messages'; observations: Observation[] }
  | { type: 'attempt'; row: Attempt }
  | { type: 'started'; id: string; experimentId: string }
  | { type: 'evaluated'; id: string; experimentId: string; evaluation: Evaluation }
  | { type: 'review'; id: string; takeaway: string; by: Lesson['reviewedBy'] }
  | { type: 'outcome'; id: string; lesson: Lesson };

const keyOf = (trigger: Trigger) => issueKey(trigger.productId, trigger.topic);

export class AgentMemory {
  readonly counter: TriggerCounter;
  readonly attempts = new Map<string, Attempt>();
  readonly active = new Map<string, Attempt>();
  readonly ready = new Map<string, Trigger>();
  readonly messages = new Map<string, IndexedObservation>();
  private readonly questionsBySource: Record<QuestionSource, Observation[]> = { all: [], buyers: [], tests: [] };
  private readonly byIssue = new Map<string, Attempt[]>();
  private readonly recent = new Map<string, Message[]>();
  private readonly held = new Map<string, TagResult[]>();
  private readonly experiments = new Map<string, string>();
  private readonly liveArm = new Map<string, Arm>();
  private readonly file: string;

  constructor(storeId: string, threshold: number, stateDir = process.env.SHLOOP_STATE_DIR ?? resolve(import.meta.dirname, '../../../state')) {
    this.counter = new TriggerCounter(threshold);
    this.file = resolve(stateDir, 'agent', encodeURIComponent(storeId) + '.jsonl');
    if (!existsSync(this.file)) return;
    const bytes = readFileSync(this.file);
    const end = bytes.lastIndexOf(10) + 1;
    // A record becomes durable at its newline. Discard an interrupted last append before accepting more work.
    if (end !== bytes.length) truncateSync(this.file, end);
    for (const line of bytes.subarray(0, end).toString('utf8').split('\n')) {
      if (line) this.restore(line);
    }
  }

  record(change: Change) {
    if (change.type === 'messages') {
      const observations = change.observations.filter(item => !this.messages.has(item.message.id));
      if (!observations.length) return;
      change = { type: 'messages', observations };
    } else if (!this.accepts(change)) return;
    // The evaluator mutates its experiment between looks. The journal and in-memory history must share the same snapshot.
    const line = JSON.stringify(change);
    mkdirSync(dirname(this.file), { recursive: true });
    appendFileSync(this.file, line + '\n', { flush: true, mode: 0o600 });
    this.apply(JSON.parse(line) as Change);
  }

  private restore(line: string) {
    const saved = JSON.parse(line) as Change | { type: 'measured' } | { type: 'verdict'; id: string; verdict: Verdict };
    // Superseded journals also contained provisional measurements and manual decisions. Neither starts a trial on replay.
    if (saved.type === 'measured') return;
    if (saved.type === 'verdict') {
      const row = this.attempts.get(saved.id);
      if (row && !row.lesson) {
        row.verdict = saved.verdict;
        this.active.delete(keyOf(row.proposal.trigger));
        this.ready.delete(keyOf(row.proposal.trigger));
        this.counter.reset(row.proposal.trigger.productId, row.proposal.trigger.topic);
      }
      return;
    }
    if (saved.type === 'messages' || this.accepts(saved)) this.apply(saved);
  }

  private accepts(change: Exclude<Change, { type: 'messages' }>): boolean {
    if (change.type === 'attempt') return !this.attempts.has(change.row.proposal.id);
    const row = this.attempts.get(change.id);
    if (!row) throw new Error('Unknown attempt in agent memory');
    if (change.type === 'review') return Boolean(row.lesson &&
      (row.lesson.reviewPending || row.lesson.takeaway !== change.takeaway || row.lesson.reviewedBy !== change.by));
    if (row.verdict.status !== 'pass') return false;
    if (change.type === 'started') return !row.lesson && !this.experiments.has(change.experimentId);
    if (change.type === 'evaluated') return this.experiments.get(change.experimentId) === change.id &&
      !row.evaluations?.some(e => e.experimentId === change.experimentId && e.look === change.evaluation.look);
    return !row.lesson && !!row.experimentId && row.experimentId === change.lesson.experimentId;
  }

  context(message: Message): Message[] {
    return this.recent.get(JSON.stringify([message.customerId, message.enquiryId])) ?? [];
  }

  history(trigger: Trigger): Attempt[] { return this.byIssue.get(keyOf(trigger)) ?? []; }

  questions(source: QuestionSource, limit: number, after?: string): Observation[] | undefined {
    const cursor = after === undefined ? undefined : this.messages.get(after);
    if (after !== undefined && !cursor) return undefined;
    // Counts at the cursor make even a page from the other source a direct slice.
    let start = 0;
    if (cursor) {
      start = source === 'all' ? cursor.allCount : cursor.buyerCount;
      if (source === 'tests') start = cursor.allCount - cursor.buyerCount;
    }
    return this.questionsBySource[source].slice(start, start + limit).map(({ message, tags }) => ({
      message: { id: message.id, enquiryId: message.enquiryId, customerId: message.customerId,
        productId: message.productId, text: message.text, at: message.at,
        ...(message.experimentId !== undefined && { experimentId: message.experimentId }),
        ...(message.arm !== undefined && { arm: message.arm }) },
      tags: tags.map(({ messageId, customerId, productId, topic, confidence }) =>
        ({ messageId, customerId, productId, topic, confidence })),
    }));
  }

  private count(tag: TagResult) {
    const trigger = this.counter.add(tag, this.messages.get(tag.messageId)?.message.text);
    if (trigger) this.ready.set(keyOf(trigger), trigger);
  }

  private observe(item: Observation) {
    const { message, tags } = item;
    if (this.messages.has(message.id)) return;
    this.questionsBySource.all.push(item);
    this.questionsBySource[message.experimentId == null ? 'buyers' : 'tests'].push(item);
    this.messages.set(message.id, { ...item, allCount: this.questionsBySource.all.length,
      buyerCount: this.questionsBySource.buyers.length });
    const conversation = JSON.stringify([message.customerId, message.enquiryId]);
    this.recent.set(conversation, [...this.context(message).slice(-5), message]);
    for (const tag of tags) {
      if (tag.topic === 'none') continue;
      const finished = message.experimentId && this.liveArm.get(message.experimentId);
      if (finished && message.arm && message.arm !== finished) continue;
      const owner = message.experimentId && this.experiments.get(message.experimentId);
      const pending = owner && !finished ? this.attempts.get(owner) : this.active.get(issueKey(tag.productId, tag.topic));
      if (pending && !pending.lesson) {
        const id = pending.proposal.id;
        const held = this.held.get(id) ?? [];
        held.push(tag);
        this.held.set(id, held);
      } else this.count(tag);
    }
  }

  private release(row: Attempt, arm: Arm) {
    const { trigger, id } = row.proposal;
    const key = keyOf(trigger);
    this.active.delete(key);
    this.counter.reset(trigger.productId, trigger.topic);
    const eligible: string[] = [];
    for (const tag of this.held.get(id) ?? []) {
      const input = this.messages.get(tag.messageId)!.message;
      const surviving = input.experimentId ? this.liveArm.get(input.experimentId) ?? arm : arm;
      if (!input.arm || input.arm === surviving) {
        this.count(tag);
        if (issueKey(tag.productId, tag.topic) === key) eligible.push(tag.messageId);
      }
    }
    this.held.delete(id);
    return eligible;
  }

  private apply(change: Change) {
    if (change.type === 'messages') {
      for (const item of change.observations) this.observe(item);
      return;
    }
    if (change.type === 'attempt') {
      const row = change.row;
      const { trigger, id } = row.proposal;
      const key = keyOf(trigger);
      this.ready.delete(key);
      this.attempts.set(id, row);
      const rows = this.history(trigger);
      rows.push(row);
      this.byIssue.set(key, rows);
      if (row.verdict.status === 'pass') this.active.set(key, row);
      else this.counter.reset(trigger.productId, trigger.topic);
      return;
    }
    const row = this.attempts.get(change.id);
    if (!row) throw new Error('Unknown attempt in agent memory');
    if (change.type === 'started') {
      if (row.experimentId && row.experimentId !== change.experimentId) this.liveArm.set(row.experimentId, 'A');
      row.experimentId = change.experimentId;
      this.active.set(keyOf(row.proposal.trigger), row);
      this.experiments.set(change.experimentId, change.id);
    } else if (change.type === 'evaluated') {
      (row.evaluations ??= []).push({ ...change.evaluation, experimentId: change.experimentId });
    } else if (change.type === 'review') {
      if (!row.lesson) throw new Error('Review received before a measured outcome');
      row.lesson.takeaway = change.takeaway;
      row.lesson.reviewedBy = change.by;
      delete row.lesson.reviewPending;
    } else {
      row.lesson = change.lesson;
      const score = row.lesson.comparison;
      if (score) row.lesson.improvement = score.metric === 'questionRate'
        ? score.a.questionRate - score.b.questionRate : score.b.cvr - score.a.cvr;
      const { outcome } = change.lesson.decision;
      const arm = outcome === 'promote' ? 'B' : 'A';
      this.liveArm.set(change.lesson.experimentId, arm);
      const eligible = this.release(row, arm);
      if (outcome === 'hold' || outcome === 'demote') {
        const origin = row.proposal.trigger;
        const ids = [...new Set([...origin.messageIds, ...eligible])];
        const customers = new Set(ids.map(id => this.messages.get(id)!.message.customerId));
        this.ready.set(keyOf(origin), { ...origin, customers: Math.max(origin.customers, customers.size),
          messageIds: ids.slice(-Math.max(12, origin.messageIds.length)) });
      }
    }
  }
}
