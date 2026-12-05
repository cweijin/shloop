import { isRealBuyer } from './buyer-source.js';
export { isRealBuyer } from './buyer-source.js';
import type { EngineReceipt, ModelFailure } from './engines.js';
import { appendFileSync, existsSync, mkdirSync, readFileSync, truncateSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { QuestionFeed } from './question-feed.js';
import type { Arm, Comparison, Decision, Evaluation, Message, Proposal, TagResult, Trigger, Verdict } from '../contracts/index.js';
import { issueKey, TriggerCounter } from './logic/trigger.js';
import type { Measurement } from './logic/measurability.js';

export interface ResidualSample { messageId: string; quote: string; matchedFacts: string[] }
export interface ArmResiduals { count: number; factCounts: Record<string, number>; samples: ResidualSample[] }
type Residuals = Record<Arm, ArmResiduals>;

export interface BlockedIssue {
  trigger: Trigger;
  status: 'exhausted' | 'not_measurable' | 'model_failed';
  failure?: ModelFailure;
  engines?: Partial<Record<'planning' | 'seller_rules', EngineReceipt>>;
  reason: string;
  coveredFacts: string[];
  catalogSignature: string;
  measurement?: Measurement;
  retries?: number;
  nextRetryAt?: string;
}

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
  reviewedBy?: 'model' | 'codex_astra' | 'metrics' | 'metrics_after_error' | 'model_failed';
  model?: string | null; latencyMs?: number;
  status?: 'model_failed'; errorClass?: string;
  calibration?: { metric: string; predictedA: number | null; predictedB: number | null; measuredA: number; measuredB: number };
  reviewPending?: boolean;
  requiredReview?: boolean;
}

export interface Attempt {
  proposal: Proposal;
  verdict: Verdict;
  baseVersion: string;
  experimentId?: string;
  planner?: 'model' | 'codex_astra' | 'catalog' | 'catalog_after_error';
  rulesCheckedBy?: 'not_applicable' | 'catalog' | 'model' | 'codex_astra' | 'catalog_after_error';
  engines?: { planning: EngineReceipt; seller_rules: EngineReceipt };
  evaluations?: (Evaluation & { experimentId: string })[];
  measurement?: Measurement;
  residuals?: Record<string, Residuals>;
  prePromotionMessageIds?: string[];
  lesson?: Lesson;
}

export interface Observation {
  message: Message;
  tags: (TagResult & Partial<EngineReceipt>)[];
  failure?: ModelFailure;
  matchedFacts?: string[];
  factsByIssue?: Record<string, string[]>;
}
type Change =
  | { type: 'messages'; observations: Observation[] }
  | { type: 'blocked'; state: BlockedIssue }
  | { type: 'catalog_baseline'; trigger: Trigger; signature: string }
  | { type: 'reopened'; trigger: Trigger }
  | { type: 'retry_started'; trigger: Trigger }
  | { type: 'attempt'; row: Attempt }
  | { type: 'started'; id: string; experimentId: string }
  | { type: 'evaluated'; id: string; experimentId: string; evaluation: Evaluation }
  | { type: 'review'; id: string; takeaway?: string; by: Lesson['reviewedBy']; engine?: EngineReceipt; failure?: ModelFailure }
  | { type: 'outcome'; id: string; lesson: Lesson };

const keyOf = (trigger: Trigger) => issueKey(trigger.productId, trigger.topic);
const retryableErrors = new Set(['timeout', 'invalid_response', 'provider_error', 'rate_limit', 'unavailable']);
const isTransient = (state: BlockedIssue) => state.status === 'model_failed' &&
  retryableErrors.has(state.failure?.errorClass ?? '');
const needsRetryDeadline = (state: BlockedIssue) => isTransient(state) && !state.nextRetryAt && (state.retries ?? 0) < 3;
const conversationOf = (m: Message) => JSON.stringify([m.customerId, m.enquiryId, m.experimentId ?? null, m.arm ?? null, isRealBuyer(m)]);
const newArm = (): ArmResiduals => ({ count: 0, factCounts: Object.create(null), samples: [] });

export class AgentMemory {
  readonly questions = new QuestionFeed();
  readonly counter: TriggerCounter;
  readonly attempts = new Map<string, Attempt>();
  readonly active = new Map<string, Attempt>();
  readonly ready = new Map<string, Trigger>();
  readonly blocked = new Map<string, BlockedIssue>();
  readonly messages = new Map<string, Observation>();
  private readonly byIssue = new Map<string, Attempt[]>();
  private readonly recent = new Map<string, Message[]>();
  private readonly held = new Map<string, TagResult[]>();
  private readonly experiments = new Map<string, string>();
  private readonly residuals = new Map<string, Residuals>();
  private readonly real = new Map<string, { ids: Set<string>; customers: Set<string> }>();
  private readonly retryCounts = new Map<string, number>();
  private readonly waitingRetries = new Map<string, BlockedIssue>();
  private readonly unfinishedRetries = new Map<string, BlockedIssue>();
  private readonly file: string;

  constructor(storeId: string, private readonly threshold: number, stateDir = process.env.SHLOOP_STATE_DIR ?? resolve(import.meta.dirname, '../../../state')) {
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
    // A retry claimed before a process exit still consumes its slot. Start a fresh cooldown.
    for (const state of [...this.unfinishedRetries.values()]) this.record({ type: 'blocked', state });
    // Older journals can have retry budget left but no deadline for a provider error.
    for (const state of this.blocked.values()) {
      if (needsRetryDeadline(state)) this.record({ type: 'blocked', state });
    }
  }

  record(change: Change) {
    if (change.type === 'messages') {
      const observations = change.observations.filter(item => !this.messages.has(item.message.id));
      if (!observations.length) return;
      change = { type: 'messages', observations };
    } else if (!this.accepts(change)) return;
    if (change.type === 'blocked' && change.state.status === 'model_failed') {
      const retries = this.retryCounts.get(change.state.trigger.id) ?? 0;
      const nextRetryAt = isTransient(change.state) && retries < 3 ? new Date(Date.now() + 60_000).toISOString() : undefined;
      change = { type: 'blocked', state: { ...change.state, retries, nextRetryAt } };
    }
    if (change.type === 'attempt' && !change.row.proposal.patches.length) throw new Error('An attempt requires a proposed change');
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
    if (saved.type === 'blocked') {
      // A persisted stop remains authoritative if the configured customer threshold changes on restart.
      this.apply(saved);
      return;
    }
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
    // Earlier versions reported exhausted candidates as a rejected proposal with no patches.
    if (saved.type === 'attempt' && saved.row.verdict.status === 'fail' && !saved.row.proposal.patches.length) {
      const trigger = this.realTrigger(saved.row.proposal.trigger);
      const key = keyOf(trigger);
      if (trigger.customers >= this.threshold) {
        const facts = trigger.messageIds.flatMap(id => {
          const observation = this.messages.get(id)!;
          return observation.factsByIssue?.[key] ?? observation.matchedFacts ?? [];
        });
        this.apply({ type: 'blocked', state: { trigger, status: 'exhausted',
          reason: saved.row.verdict.violations.join(' ') || 'No untried candidate remained.',
          coveredFacts: [...new Set(facts)], catalogSignature: '' } });
      }
      return;
    }
    if (saved.type === 'messages' || this.accepts(saved)) this.apply(saved);
  }

  private accepts(change: Exclude<Change, { type: 'messages' }>): boolean {
    if (change.type === 'blocked') {
      const key = keyOf(change.state.trigger);
      const old = this.blocked.get(key);
      return this.ready.get(key)?.id === change.state.trigger.id ||
        (!!old && old.trigger.id === change.state.trigger.id && needsRetryDeadline(old));
    }
    if (change.type === 'catalog_baseline') {
      const state = this.blocked.get(keyOf(change.trigger));
      return state?.trigger.id === change.trigger.id && state.catalogSignature === '' && !!change.signature;
    }
    if (change.type === 'reopened') return this.blocked.get(keyOf(change.trigger))?.trigger.id === change.trigger.id;
    if (change.type === 'retry_started') return this.waitingRetries.has(change.trigger.id) &&
      this.ready.get(keyOf(change.trigger))?.id === change.trigger.id;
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
    return this.recent.get(conversationOf(message)) ?? [];
  }

  history(trigger: Trigger): Attempt[] { return this.byIssue.get(keyOf(trigger)) ?? []; }

  realTrigger(trigger: Trigger): Trigger {
    const evidence = this.real.get(keyOf(trigger));
    return { ...trigger, customers: evidence?.customers.size ?? 0, messageIds: [...(evidence?.ids ?? [])] };
  }

  retryResiduals(experimentId: string, arm: Arm, limit = 5): ResidualSample[] {
    if (!this.experiments.has(experimentId)) return [];
    return structuredClone(this.residuals.get(experimentId)?.[arm].samples.slice(0, Math.max(0, Math.min(5, limit))) ?? []);
  }

  reconsider(signatureFor: (trigger: Trigger) => string, baselineChanged?: (state: BlockedIssue) => boolean) {
    for (const state of [...this.blocked.values()]) {
      if (state.status === 'model_failed') {
        if (isTransient(state) && state.nextRetryAt && Date.now() >= Date.parse(state.nextRetryAt)) {
          this.record({ type: 'reopened', trigger: state.trigger });
        }
        continue;
      }
      const signature = state.status === 'exhausted' ? signatureFor(state.trigger) : undefined;
      if (signature && !state.catalogSignature) {
        this.record({ type: 'catalog_baseline', trigger: state.trigger, signature });
        continue;
      }
      const changed = state.status === 'exhausted' ? signature !== state.catalogSignature : baselineChanged?.(state);
      if (changed) this.record({ type: 'reopened', trigger: state.trigger });
    }
  }

  private count(tag: TagResult) {
    const key = issueKey(tag.productId, tag.topic);
    const fired = this.counter.add(tag, this.messages.get(tag.messageId)?.message.text);
    const trigger = this.ready.get(key) ?? fired;
    if (trigger && !this.blocked.has(key) && !this.active.has(key)) this.ready.set(key, this.realTrigger(trigger));
  }

  private rememberBuyer(key: string, message: Message) {
    const real = this.real.get(key) ?? { ids: new Set<string>(), customers: new Set<string>() };
    real.ids.add(message.id);
    real.customers.add(message.customerId);
    this.real.set(key, real);
  }

  private residual(item: Observation, experimentId: string, arm: Arm) {
    const trial = this.residuals.get(experimentId) ?? { A: newArm(), B: newArm() };
    this.residuals.set(experimentId, trial);
    const owner = this.experiments.get(experimentId);
    const row = owner && this.attempts.get(owner);
    if (row) (row.residuals ??= Object.create(null))[experimentId] = trial;
    const summary = trial[arm];
    const facts = [...new Set([...(item.matchedFacts ?? []), ...Object.values(item.factsByIssue ?? {}).flat()])];
    summary.count++;
    for (const fact of facts) summary.factCounts[fact] = (summary.factCounts[fact] ?? 0) + 1;
    const sample = { messageId: item.message.id, quote: item.message.text, matchedFacts: facts };
    const samples = summary.samples;
    if (samples.some(s => s.quote === sample.quote)) return;
    if (samples.length < 5) {
      samples.push(sample);
      return;
    }
    // Prefer a question about a new fact over a second example of facts already represented.
    if (!facts.some(fact => samples.every(s => !s.matchedFacts.includes(fact)))) return;
    const redundant = samples.findIndex(s => s.matchedFacts.every(fact =>
      samples.some(other => other !== s && other.matchedFacts.includes(fact))));
    if (redundant >= 0) {
      samples.splice(redundant, 1);
      samples.push(sample);
    }
  }

  private observe(item: Observation) {
    const { message, tags } = item;
    if (this.messages.has(message.id)) return;
    this.messages.set(message.id, item);
    const conversation = conversationOf(message);
    this.recent.set(conversation, [...this.context(message).slice(-5), message]);
    if (!isRealBuyer(message)) {
      if (message.experimentId && message.arm) this.residual(item, message.experimentId, message.arm);
      return;
    }
    if (tags.length && tags.every(t => t.topic === 'none')) {
      const productId = message.productId ?? tags.find(t => t.productId)?.productId;
      if (productId) {
        const key = issueKey(productId, 'product_description_misleading');
        const stop = this.blocked.get(key);
        const facts = item.factsByIssue?.[key] ?? item.matchedFacts ?? [];
        if (stop && stop.status !== 'model_failed' && facts.some(fact => !stop.coveredFacts.includes(fact))) {
          // A grounded neutral enquiry supplies context for an open issue without becoming a threshold vote.
          this.real.get(key)?.ids.add(message.id);
          this.reopen(stop.trigger);
        }
      }
      return;
    }
    const observedIssues = new Set<string>();
    for (const tag of tags) {
      if (tag.topic === 'none') continue;
      const key = issueKey(tag.productId, tag.topic);
      if (observedIssues.has(key)) continue;
      observedIssues.add(key);
      this.rememberBuyer(key, message);
      const stop = this.blocked.get(key);
      if (stop) {
        stop.trigger = this.realTrigger(stop.trigger);
        const facts = item.factsByIssue?.[key] ?? item.matchedFacts ?? [];
        if (stop.status === 'not_measurable' || (stop.status === 'exhausted' && facts.some(fact => !stop.coveredFacts.includes(fact)))) {
          this.reopen(stop.trigger);
        }
      }
      const id = this.active.get(key)?.proposal.id;
      if (id) {
        const held = this.held.get(id) ?? [];
        held.push(tag);
        this.held.set(id, held);
        continue;
      }
      this.count(tag);
    }
  }

  private reopen(trigger: Trigger) {
    const key = keyOf(trigger);
    this.blocked.delete(key);
    const real = this.realTrigger(trigger);
    if (real.customers) this.ready.set(key, real);
  }

  private release(row: Attempt, lesson: Lesson) {
    const { trigger, id } = row.proposal;
    const key = keyOf(trigger);
    this.active.delete(key);
    this.counter.reset(trigger.productId, trigger.topic);
    const promotedAt = lesson.decision.outcome === 'promote' ? Date.parse(lesson.at) : undefined;
    // The journal retains every observation. A promotion starts a new threshold and planning evidence window.
    if (promotedAt !== undefined) this.real.delete(key);
    for (const tag of this.held.get(id) ?? []) {
      if (promotedAt !== undefined) {
        const { message } = this.messages.get(tag.messageId)!;
        if (Date.parse(message.at) < promotedAt) {
          (row.prePromotionMessageIds ??= []).push(message.id);
          continue;
        }
        this.rememberBuyer(key, message);
      }
      this.count(tag);
    }
    this.held.delete(id);
  }

  private apply(change: Change) {
    if (change.type === 'messages') {
      for (const item of change.observations) {
        this.questions.append(item);
        this.observe(item);
      }
      return;
    }
    if (change.type === 'blocked') {
      const state = { ...change.state, trigger: this.realTrigger(change.state.trigger) };
      this.waitingRetries.delete(state.trigger.id);
      this.unfinishedRetries.delete(state.trigger.id);
      if (state.retries !== undefined) this.retryCounts.set(state.trigger.id, state.retries);
      this.ready.delete(keyOf(state.trigger));
      if (state.trigger.customers) this.blocked.set(keyOf(state.trigger), state);
      return;
    }
    if (change.type === 'reopened') {
      const previous = this.blocked.get(keyOf(change.trigger));
      if (previous && isTransient(previous)) this.waitingRetries.set(change.trigger.id, previous);
      this.reopen(change.trigger);
      return;
    }
    if (change.type === 'retry_started') {
      const previous = this.waitingRetries.get(change.trigger.id)!;
      this.retryCounts.set(change.trigger.id, (previous.retries ?? 0) + 1);
      this.unfinishedRetries.set(change.trigger.id, previous);
      this.waitingRetries.delete(change.trigger.id);
      return;
    }
    if (change.type === 'catalog_baseline') {
      this.blocked.get(keyOf(change.trigger))!.catalogSignature = change.signature;
      return;
    }
    if (change.type === 'attempt') {
      const row = change.row;
      const { trigger, id } = row.proposal;
      const key = keyOf(trigger);
      this.waitingRetries.delete(trigger.id);
      this.unfinishedRetries.delete(trigger.id);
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
      row.experimentId = change.experimentId;
      this.active.set(keyOf(row.proposal.trigger), row);
      this.experiments.set(change.experimentId, change.id);
      const prior = this.residuals.get(change.experimentId);
      if (prior) (row.residuals ??= Object.create(null))[change.experimentId] = prior;
    } else if (change.type === 'evaluated') {
      (row.evaluations ??= []).push({ ...change.evaluation, experimentId: change.experimentId });
    } else if (change.type === 'review') {
      if (!row.lesson) throw new Error('Review received before a measured outcome');
      row.lesson.takeaway = change.takeaway;
      row.lesson.reviewedBy = change.by;
      if (change.engine) Object.assign(row.lesson, { model: change.engine.model, latencyMs: change.engine.latencyMs });
      if (change.failure) {
        Object.assign(row.lesson, { status: 'model_failed', errorClass: change.failure.errorClass });
        this.ready.delete(keyOf(row.proposal.trigger));
      }
      delete row.lesson.reviewPending;
    } else {
      row.lesson = change.lesson;
      const score = row.lesson.comparison;
      if (score) row.lesson.improvement = score.metric === 'questionRate'
        ? score.a.questionRate - score.b.questionRate : score.b.cvr - score.a.cvr;
      const { outcome } = change.lesson.decision;
      this.release(row, change.lesson);
      if (outcome === 'hold' || outcome === 'demote') {
        const trigger = this.realTrigger(row.proposal.trigger);
        // A pre-upgrade trial may have been opened entirely by simulated questions.
        if (trigger.customers >= this.threshold) this.ready.set(keyOf(trigger), trigger);
      }
    }
  }
}
