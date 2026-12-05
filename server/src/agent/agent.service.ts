import { createHash } from 'node:crypto';
import { BadRequestException, ConflictException, Inject, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { EventEmitterReadinessWatcher, OnEvent } from '@nestjs/event-emitter';
import { EventBusService } from '../common/event-bus.service.js';
import { LlmService } from '../common/llm.service.js';
import { EVENTS, ShopEventStore, StoreApi, type EventPayloads, type Message, type Proposal, type Rules, type ShopEvent, type StoreView, type Trigger, type Verdict } from '../contracts/index.js';
import { AgentMemory, isRealBuyer, type Attempt, type Observation } from './agent-memory.js';
import { EngineCounts, StageError, astraModel, decisionsModel, invalidResponse, modeOf, modelError, receipt, type EngineReceipt } from './engines.js';
import { plan } from './plan.js';
import { issueKey } from './logic/trigger.js';
import { matchingDetails, unverifiedSellerNotes } from './logic/grounding.js';
import { baseline, forecast, measureProposal } from './logic/measurability.js';
import { taggedNameAsks } from './logic/tagged-name-asks.js';
import { sellerPrompt, sellerSchema, lessonPrompt, lessonSchema } from './prompts/planning.js';
import { tagMessage, type AgentModel } from './logic/tagger.js';
import { validateProposal } from './logic/validate.js';
import type { QuestionSource } from './question-feed.js';

@Injectable()
export class AgentService implements OnApplicationBootstrap {
  private readonly memory: AgentMemory;
  private readonly tagCache = new Map<string, Promise<Awaited<ReturnType<typeof tagMessage>>>>();
  private readonly counts = new EngineCounts();
  private readonly planning = new Map<string, Promise<void>>();
  private readonly reviews = new Set<Promise<void>>();
  private intake: Promise<unknown> = Promise.resolve();
  private tail: Promise<unknown> = Promise.resolve();
  private baselineEvents?: ShopEvent[];
  private readonly log = new Logger(AgentService.name);

  constructor(@Inject(StoreApi) private readonly store: StoreApi,
    @Inject(EventBusService) private readonly bus: EventBusService,
    @Inject(ShopEventStore) private readonly tracking: ShopEventStore,
    @Inject(LlmService) private readonly model: AgentModel,
    @Inject(EventEmitterReadinessWatcher) private readonly listeners: EventEmitterReadinessWatcher) {
    this.memory = new AgentMemory(store.snapshot().store.id, Number(process.env.SHLOOP_THRESHOLD || 5));
  }

  onApplicationBootstrap() {
    void this.listeners.waitUntilReady().then(async () => {
      for (const row of this.memory.attempts.values()) {
        if (row.lesson?.reviewPending) this.scheduleReview(row);
      }
      await Promise.all(this.reviews);
      await this.drain();
    }).catch(error => this.report(error));
  }

  // Only synchronous commits run on the journal queue. Hosted work runs outside it.
  private serial<T>(task: () => T): Promise<T> {
    const next = this.tail.then(task);
    this.tail = next.catch(() => undefined);
    return next;
  }

  private report(error: unknown) {
    this.log.error(error instanceof Error ? error.message : 'Agent event failed');
  }

  async ingest(messages: Message[]) {
    const intake = this.intake.then(async () => {
      const seen = new Map<string, Message>();
      for (const m of messages) {
        if (!m || ![m.id, m.customerId, m.enquiryId, m.text, m.at].every(v => typeof v === 'string' && v.trim())
          || !Number.isFinite(Date.parse(m.at)) || (m.productId !== null && typeof m.productId !== 'string')
          || (m.arm != null && m.arm !== 'A' && m.arm !== 'B') || (m.experimentId != null && (typeof m.experimentId !== 'string' || !m.experimentId.trim()))) {
          throw new BadRequestException('Each message needs valid IDs, text, productId and timestamp');
        }
        const existing = this.memory.messages.get(m.id)?.message ?? seen.get(m.id);
        if (existing && ['customerId', 'enquiryId', 'productId', 'text', 'at', 'experimentId', 'arm'].some(k =>
          (existing[k as keyof Message] ?? null) !== (m[k as keyof Message] ?? null))) {
          throw new ConflictException('A message ID already has different content');
        }
        seen.set(m.id, m);
      }
      await this.observe([...seen.values()]);
    });
    this.intake = intake.catch(() => undefined);
    await intake;
    if (!messages.length) await Promise.all([...this.reviews, ...this.planning.values()]);
    await this.drain();
    return this.proposals();
  }

  private async observe(messages: Message[]) {
    const products = this.store.snapshot().products;
    const catalog = products.map(p => [p.id, p.name, p.facts.sku]);
    const conversations = new Map<string, Message[]>();
    const jobs = messages.filter(m => !this.memory.messages.has(m.id))
      .sort((a,b) => Date.parse(a.at) - Date.parse(b.at))
      .map(message => {
        const key = JSON.stringify([message.customerId, message.enquiryId, message.experimentId ?? null, message.arm ?? null, isRealBuyer(message)]);
        const prior = (conversations.get(key) ?? this.memory.context(message)).filter(m => Date.parse(m.at) <= Date.parse(message.at));
        conversations.set(key, [...prior.slice(-5), message]);
        return { message, prior };
      });
    const observations = new Array<Observation>(jobs.length);
    let next = 0;
    const worker = async () => {
      while (next < jobs.length) {
        const i = next++;
        const { message, prior } = jobs[i];
        const start = performance.now();
        let tags: Observation['tags'] = [];
        let failure: Observation['failure'];
        try {
          if (!isRealBuyer(message)) {
            const engine = receipt('test_traffic', start);
            tags = [{ messageId: message.id, customerId: message.customerId, productId: message.productId,
              topic: 'none', confidence: 0, ...engine }];
            this.counts.add('tagging', engine);
          } else {
            const required = modeOf(this.model) === 'required';
            const cacheKey = JSON.stringify([catalog, message.text, message.productId, prior.map(p => [p.productId, p.text])]);
            let request = required ? undefined : this.tagCache.get(cacheKey);
            if (!request) {
              request = tagMessage(message, prior, products, this.model);
              if (!required) {
                if (this.tagCache.size >= 512) this.tagCache.delete(this.tagCache.keys().next().value!);
                this.tagCache.set(cacheKey, request);
              }
            }
            const result = await request;
            if (result.some(t => t.by === 'keywords_after_error')) this.tagCache.delete(cacheKey);
            tags = result.map(t => {
              const engine = receipt(t.by, start, t.by === 'openai_decisions' ? decisionsModel :
                t.by === 'llm' ? process.env.LLM_MODEL ?? null : null);
              this.counts.add('tagging', engine);
              return { ...t, ...engine, messageId: message.id, customerId: message.customerId };
            });
          }
        } catch (error) {
          if (!(error instanceof StageError)) throw error;
          failure = error.failure;
          this.counts.add('tagging', failure);
        }
        const page = products.find(p => p.id === (message.productId ?? tags[0]?.productId));
        observations[i] = { message, tags, ...(failure && { failure }),
          matchedFacts: page ? matchingDetails(page, [message.text]).map(detail => detail.key) : [] };
      }
    };
    await Promise.all(Array.from({ length: Math.min(8, jobs.length) }, worker));
    if (observations.length) await this.serial(() => this.memory.record({ type: 'messages', observations }));
  }

  private events() { return this.baselineEvents ??= this.tracking.list().filter(e => e.experimentId == null); }

  private nameAsks(trigger: Trigger) {
    if (trigger.topic === 'product_name_misleading' && trigger.productId) {
      return taggedNameAsks(trigger.productId, this.events(), this.memory.messages);
    }
  }

  private catalogSignature(trigger: Trigger, view: StoreView) {
    const subject = trigger.productId === null ? view.products : view.products.find(p => p.id === trigger.productId);
    return createHash('sha256').update(JSON.stringify(subject ?? null)).digest('hex');
  }

  private async drain() {
    if (!this.memory.ready.size && !this.memory.blocked.size) return;
    const view = this.store.snapshot();
    const limit = Number(process.env.SHLOOP_PLAN_TOP ?? 0);
    if (!Number.isSafeInteger(limit) || limit < 0) throw new Error('SHLOOP_PLAN_TOP must be a nonnegative integer');
    const ranked = limit ? this.memory.counter.counts().filter(row => row.topic !== 'none').slice(0, limit)
      .map(row => issueKey(row.productId, row.topic)) : undefined;
    this.memory.reconsider(t => this.catalogSignature(t, view), state => {
      if (process.env.SHLOOP_MEASURE_GATE === 'off') return true;
      if (state.catalogSignature !== this.catalogSignature(state.trigger, view)) return true;
      const m = state.measurement;
      if (!m) return false;
      // Legacy journals pooled every question. Rebuild that forecast once from the current candidate and catalog.
      if (!m.questionScope) return true;
      const current = baseline(this.events(), m.targets, m.questionScope, m.answerableNeeds,
        m.questionScope === 'set_contents' ? this.nameAsks(state.trigger) : undefined);
      if (current.sessions === m.sessions && current.askers === m.askers && current.buyers === m.buyers &&
          current.contentsAskers === m.contentsAskers && current.uncoveredAskers === m.uncoveredAskers) return false;
      return (!m.sessions && current.sessions > 0) ||
        forecast(current, m.targets, m.kind, m.covered, m.questions, m.perArm).measurable;
    });
    const started: Promise<void>[] = [];
    for (const key of ranked ?? this.memory.ready.keys()) {
      const trigger = this.memory.ready.get(key);
      if (!trigger) continue;
      if (this.planning.has(key) || this.memory.history(trigger).at(-1)?.lesson?.reviewPending) continue;
      this.memory.record({ type: 'retry_started', trigger });
      const job = this.makeAttempt(this.memory.realTrigger(trigger)).finally(() => this.planning.delete(key));
      this.planning.set(key, job);
      started.push(job);
    }
    await Promise.all(started);
  }

  private async makeAttempt(trigger: Trigger) {
    const view = this.store.snapshot();
    const rules = this.store.rules();
    const history = this.memory.history(trigger);
    const evidence = trigger.messageIds.flatMap(id => this.memory.messages.get(id)?.message ?? []).filter(isRealBuyer);
    if (!evidence.length) return;
    const page = view.products.find(product => product.id === trigger.productId);
    const related = trigger.topic === 'product_description_misleading'
      ? [...this.memory.messages.values()].filter(o => o.message.productId === trigger.productId &&
        isRealBuyer(o.message) && o.tags.some(t => t.topic === 'none')).map(o => o.message) : [];
    const last = history.at(-1);
    const samples = last?.experimentId ? this.memory.retryResiduals(last.experimentId, 'B')
      .concat(this.memory.retryResiduals(last.experimentId, 'A')) : [];
    const testMessages = samples.flatMap(s => this.memory.messages.get(s.messageId)?.message ?? []);
    const key = issueKey(trigger.productId, trigger.topic);
    const state = { trigger, catalogSignature: this.catalogSignature(trigger, view), coveredFacts: [] as string[] };
    const engines: Partial<Record<'planning' | 'seller_rules', EngineReceipt>> = {};
    const stillCurrent = () => {
      const latest = this.memory.ready.get(key);
      if (!latest || latest.id !== trigger.id) return false;
      if (view.versionId === this.store.snapshot().versionId && latest.messageIds.length === trigger.messageIds.length) return true;
      this.planning.get(key)?.then(() => this.drain()).catch(error => this.report(error));
      return false;
    };
    try {
      const { diagnosis, proposal, engine } = await plan(this.model, trigger, evidence, page, testMessages, related, view, rules, history);
      engines.planning = engine;
      this.counts.add('planning', engine);
      state.coveredFacts = diagnosis.facets.filter(f => f.grounded).map(f => f.key);
      if (!proposal) {
        await this.serial(() => { if (stillCurrent()) this.memory.record({ type: 'blocked', state: { ...state, engines, status: 'exhausted',
          reason: 'No untried grounded candidate remains.' } }); });
        return;
      }
      const checked = await this.check(proposal, view, rules);
      engines.seller_rules = checked.engine;
      this.counts.add('seller_rules', checked.engine);
      await this.serial(() => {
        if (!stillCurrent() || proposal.patches.some(p => p.type === 'update_content' &&
          [...this.memory.active.values()].some(row => row.proposal.patches.some(other => other.type === 'update_content' &&
            other.productId === p.productId && other.payload.field === p.payload.field)))) return;
        const perArm = 2 * Number(process.env.SHLOOP_BUYERS_PER_ARM ?? rules.decision.buyersPerArm);
        const measurement = measureProposal(proposal, view, this.events(), perArm, this.nameAsks(trigger));
        const gateOff = process.env.SHLOOP_MEASURE_GATE === 'off';
        if (measurement.baselineRate !== null && measurement.predictedRate !== null) {
          proposal.hypothesis += ' ' + measurement.hypothesis;
        }
        const { verdict } = checked;
        if (verdict.status === 'pass' && !measurement.measurable && !gateOff) {
          this.memory.record({ type: 'blocked', state: { ...state, engines, status: 'not_measurable', measurement,
            reason: measurement.sessions ? 'Predicted change is below the two-look detection threshold.' : measurement.hypothesis } });
          return;
        }
        this.memory.record({ type: 'attempt', row: { proposal, verdict, baseVersion: view.versionId,
          planner: engine.by as Attempt['planner'], rulesCheckedBy: checked.engine.by as Attempt['rulesCheckedBy'],
          engines: { planning: engine, seller_rules: checked.engine }, measurement } });
        this.bus.emit(verdict.status === 'pass' ? EVENTS.proposalValidated : EVENTS.proposalRejected, { proposal, verdict });
      });
    } catch (err) {
      if (!(err instanceof StageError)) throw err;
      this.counts.add(err.failure.stage, err.failure);
      await this.serial(() => this.memory.record({ type: 'blocked', state: { ...state, engines, status: 'model_failed',
        reason: err.failure.errorClass, failure: err.failure } }));
    }
  }

  private async check(proposal: Proposal, view: StoreView, rules: Rules):
    Promise<{ verdict: Verdict; engine: EngineReceipt }> {
    const start = performance.now();
    const required = modeOf(this.model) === 'required';
    const unknown = unverifiedSellerNotes(rules);
    const instructions = this.model.agentRoutes || required
      ? [...new Set((rules.merchantNotes ?? '').split(/(?<=[.!?])\s+|\n+/).map(s => s.trim()).filter(Boolean))] : unknown;
    if (instructions.length && (required || (this.model.enabled && modeOf(this.model) !== 'off'))) {
      try {
        if (required && !this.model.agentRoutes) throw Object.assign(new Error('Hosted route unavailable'), { errorClass: 'unavailable' });
        type Reply = { assessments: { instruction: string; allowed: boolean }[] };
        const validate = (v: Reply) => {
          if (!Array.isArray(v?.assessments) || v.assessments.length !== instructions.length ||
              !instructions.every(note => v.assessments.filter(a => a?.instruction === note && typeof a.allowed === 'boolean').length === 1)) invalidResponse();
        };
        const reply = await this.model.json<Reply>(sellerPrompt, JSON.stringify({ instructions, patches: proposal.patches, catalog: view.products, rules }),
          this.model.agentRoutes ? { route: 'codex', schema: sellerSchema, validate } : undefined);
        validate(reply);
        const verdict = validateProposal(proposal, view, rules, reply.assessments);
        for (const note of reply.assessments.filter(a => !a.allowed)) {
          verdict.status = 'fail';
          const violation = 'Seller rule did not pass: ' + note.instruction;
          if (!verdict.violations.includes(violation)) verdict.violations.push(violation);
        }
        return { verdict, engine: receipt(this.model.agentRoutes ? 'codex_astra' : 'model', start,
          this.model.agentRoutes ? astraModel() : process.env.LLM_MODEL ?? null) };
      } catch (error) {
        if (required) throw modelError('seller_rules', start, error);
        return { verdict: validateProposal(proposal, view, rules), engine: receipt('catalog_after_error', start) };
      }
    }
    return { verdict: validateProposal(proposal, view, rules), engine: receipt(required ? 'not_applicable' : 'catalog', start) };
  }

  engines() { return { mode: modeOf(this.model), stages: this.counts.stages, fallbacks: this.counts.fallbacks,
    failures: this.counts.failures, modelFailedIssues: this.issues().filter(issue => issue.status === 'model_failed').length,
    pending: this.planning.size + this.reviews.size }; }
  topics() { return this.memory.counter.counts(); }
  questions(source: QuestionSource, limit: number, after?: string) { return this.memory.questions.page(source, limit, after); }
  proposals() { return [...this.memory.attempts.values()].map(({ proposal, verdict }) => ({ proposal, verdict })); }
  history(productId?: string, topic?: string) {
    return [...this.memory.attempts.values()].filter(({ proposal: { trigger } }) =>
      (productId === undefined || (trigger.productId ?? 'store') === productId) && (topic === undefined || trigger.topic === topic));
  }
  issues() { return [...this.memory.blocked.values()]; }

  @OnEvent(EVENTS.eventsAppended)
  onTraffic() {
    this.baselineEvents = undefined;
    if (this.memory.blocked.size) return this.drain().catch(error => this.report(error));
  }

  @OnEvent(EVENTS.versionCreated)
  onCatalog() { return this.drain().catch(error => this.report(error)); }

  tags() { return [...this.memory.messages.values()].flatMap(item => item.tags); }

  @OnEvent(EVENTS.questionAsked)
  onQuestion({ message }: EventPayloads[typeof EVENTS.questionAsked]) {
    if (!isRealBuyer(message)) {
      const work = this.intake.then(() => this.observe([message]));
      this.intake = work.catch(error => this.report(error));
      return this.intake;
    }
    return this.ingest([message]).catch(error => this.report(error));
  }

  @OnEvent(EVENTS.experimentStarted)
  onStart({ experiment }: EventPayloads[typeof EVENTS.experimentStarted]) {
    const row = this.memory.attempts.get(experiment.proposal.id);
    if (row && !row.lesson && !row.experimentId) {
      this.memory.record({ type: 'started', id: row.proposal.id, experimentId: experiment.id });
    }
  }

  @OnEvent(EVENTS.experimentEvaluated)
  onEvaluated({ experiment, look, alpha, comparison, decision, final }: EventPayloads[typeof EVENTS.experimentEvaluated]) {
    const row = this.memory.attempts.get(experiment.proposal.id);
    if (row && row.experimentId === experiment.id && !row.lesson &&
        !row.evaluations?.some(e => e.experimentId === experiment.id && e.look === look)) {
      this.memory.record({ type: 'evaluated', id: row.proposal.id, experimentId: experiment.id,
        evaluation: structuredClone({ look, alpha, comparison, decision, final }) });
    }
  }

  @OnEvent(EVENTS.experimentDecided)
  onDecision({ experiment, decision }: EventPayloads[typeof EVENTS.experimentDecided]) {
    const result = structuredClone({ id: experiment.id, proposalId: experiment.proposal.id, comparison: experiment.comparison,
      controlVersionId: experiment.controlVersionId, finished: experiment.finished, target: experiment.target,
      at: experiment.finishedAt ?? new Date().toISOString(), decision });
    const work = this.serial(() => {
      const row = this.memory.attempts.get(result.proposalId);
      if (!row || row.lesson || row.experimentId !== result.id) return;
      const version = result.decision.outcome === 'promote'
        ? this.store.versions().find(v => v.reason === 'experiment ' + result.id + ' promoted') : undefined;
      const metric = result.comparison?.metric;
      const calibration = row.measurement && result.comparison && metric ? {
        metric, predictedA: row.measurement.baselineRate, predictedB: row.measurement.predictedRate,
        measuredA: result.comparison.a[metric], measuredB: result.comparison.b[metric],
      } : undefined;
      this.memory.record({ type: 'outcome', id: result.proposalId, lesson: { experimentId: result.id,
        comparison: result.comparison, decision: result.decision, finished: result.finished, target: result.target,
        controlVersionId: result.controlVersionId, publishedVersionId: version?.id, at: result.at, calibration, reviewPending: true,
        requiredReview: modeOf(this.model) === 'required' } });
      return row;
    }).then(async row => { if (row) await this.review(row); }).then(() => this.drain()).catch(error => this.report(error));
    this.trackReview(work);
    return work;
  }

  private trackReview(work: Promise<void>) {
    this.reviews.add(work);
    void work.finally(() => this.reviews.delete(work)).catch(error => this.report(error));
  }

  private scheduleReview(row: Attempt) { this.trackReview(this.review(row)); }

  private async review(row: Attempt) {
    const lesson = row.lesson!;
    const start = performance.now();
    const mode = modeOf(this.model);
    if (mode === 'off' && lesson.requiredReview) return;
    const required = lesson.requiredReview === true || mode === 'required';
    let takeaway: string | undefined;
    let by: NonNullable<NonNullable<Attempt['lesson']>['reviewedBy']> = 'metrics';
    let failure: Observation['failure'];
    if (required || (modeOf(this.model) !== 'off' && this.model.enabled)) {
      try {
        if (required && !this.model.agentRoutes) throw Object.assign(new Error('Hosted route unavailable'), { errorClass: 'unavailable' });
        type Review = { takeaway: string };
        const validate = (v: Review) => { if (typeof v?.takeaway !== 'string' || !v.takeaway.trim()) invalidResponse(); };
        const result = await this.model.json<Review>(lessonPrompt,
          JSON.stringify({ diagnosis: row.proposal.diagnosis, hypothesis: row.proposal.hypothesis,
            patches: row.proposal.patches, evaluations: row.evaluations, lesson }),
          this.model.agentRoutes ? { route: 'codex', schema: lessonSchema, validate } : undefined);
        validate(result);
        takeaway = result.takeaway.trim().slice(0, 1200);
        by = this.model.agentRoutes ? 'codex_astra' : 'model';
      } catch (error) {
        if (required) { failure = modelError('lesson', start, error).failure; by = 'model_failed'; }
        else by = 'metrics_after_error';
      }
    }
    if (!takeaway && !failure) takeaway = lesson.decision.reasons.join(' ');
    const engine = failure ?? receipt(by, start, by === 'codex_astra' ? astraModel() : by === 'model' ? process.env.LLM_MODEL ?? null : null);
    this.counts.add('lesson', engine);
    await this.serial(() => this.memory.record({ type: 'review', id: row.proposal.id, takeaway, by, engine, failure }));
  }
}
