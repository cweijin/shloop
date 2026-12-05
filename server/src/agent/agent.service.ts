import { createHash } from 'node:crypto';
import { BadRequestException, ConflictException, Inject, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { EventEmitterReadinessWatcher, OnEvent } from '@nestjs/event-emitter';
import { EventBusService } from '../common/event-bus.service.js';
import { LlmService } from '../common/llm.service.js';
import { EVENTS, ShopEventStore, StoreApi, type EventPayloads, type Message, type Proposal, type Rules, type ShopEvent, type StoreView, type Trigger, type Verdict } from '../contracts/index.js';
import { AgentMemory, isRealBuyer, type Attempt } from './agent-memory.js';
import { diagnoseFromTemplate } from './logic/diagnose.js';
import { matchingDetails, unverifiedSellerNotes } from './logic/grounding.js';
import { groundedCandidates, proposeFromTemplate } from './logic/propose.js';
import { baseline, forecast, measureProposal } from './logic/measurability.js';
import { plannerPrompt, plannerSchema, sellerPrompt, sellerSchema, lessonPrompt, lessonSchema } from './prompts/planning.js';
import { tagMessage, type AgentModel } from './logic/tagger.js';
import { validateProposal } from './logic/validate.js';
import type { QuestionSource } from './question-feed.js';

@Injectable()
export class AgentService implements OnApplicationBootstrap {
  private readonly memory: AgentMemory;
  private readonly tagCache = new Map<string, Awaited<ReturnType<typeof tagMessage>>>();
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
    void this.listeners.waitUntilReady().then(() => this.serial(async () => {
      for (const row of this.memory.attempts.values()) {
        if (row.lesson?.reviewPending) await this.review(row);
      }
      await this.drain();
    })).catch(error => this.report(error));
  }

  private serial<T>(task: () => Promise<T>): Promise<T> {
    const next = this.tail.then(task);
    this.tail = next.catch(() => undefined);
    return next;
  }

  private report(error: unknown) {
    this.log.error(error instanceof Error ? error.message : 'Agent event failed');
  }

  ingest(messages: Message[]) {
    return this.serial(async () => {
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
      await this.drain();
      return this.proposals();
    });
  }

  private async observe(messages: Message[]) {
    const products = this.store.snapshot().products;
    const catalog = products.map(p => [p.id, p.name, p.facts.sku]);
    const batch = [];
    const conversations = new Map<string, Message[]>();
    for (const m of messages) {
      if (this.memory.messages.has(m.id)) continue;
      const key = JSON.stringify([m.customerId, m.enquiryId, m.experimentId ?? null, m.arm ?? null, isRealBuyer(m)]);
      const prior = conversations.get(key) ?? this.memory.context(m);
      const model = isRealBuyer(m) ? this.model : { enabled: false, json: this.model.json };
      const cacheKey = JSON.stringify([model.enabled, catalog, m.text, m.productId, prior.map(p => [p.productId, p.text])]);
      const cached = this.tagCache.get(cacheKey);
      const tags = cached ? cached.map(t => ({ ...t, messageId: m.id, customerId: m.customerId })) :
        await tagMessage(m, prior, products, model);
      if (!cached && tags.every(t => t.by !== 'keywords_after_error')) {
        if (this.tagCache.size >= 512) this.tagCache.delete(this.tagCache.keys().next().value!);
        this.tagCache.set(cacheKey, tags);
      }
      conversations.set(key, [...prior.slice(-5), m]);
      const page = products.find(p => p.id === (m.productId ?? tags[0]?.productId));
      const matchedFacts = page ? matchingDetails(page, [m.text]).map(detail => detail.key) : [];
      batch.push({ message: m, tags, matchedFacts });
    }
    if (batch.length) this.memory.record({ type: 'messages', observations: batch });
  }

  private events() { return this.baselineEvents ??= this.tracking.list().filter(e => e.experimentId == null); }

  private catalogSignature(trigger: Trigger, view: StoreView) {
    const subject = trigger.productId === null ? view.products : view.products.find(p => p.id === trigger.productId);
    return createHash('sha256').update(JSON.stringify(subject ?? null)).digest('hex');
  }

  private async drain() {
    if (!this.memory.ready.size && !this.memory.blocked.size) return;
    const view = this.store.snapshot();
    this.memory.reconsider(t => this.catalogSignature(t, view), state => {
      if (state.catalogSignature !== this.catalogSignature(state.trigger, view)) return true;
      const m = state.measurement;
      if (!m) return false;
      // Legacy journals pooled every question. Rebuild that forecast once from the current candidate and catalog.
      if (!m.questionScope) return true;
      const current = baseline(this.events(), m.targets, m.questionScope);
      if (current.sessions === m.sessions && current.askers === m.askers && current.buyers === m.buyers &&
          current.contentsAskers === m.contentsAskers) return false;
      return (!m.sessions && current.sessions > 0) ||
        forecast(current, m.targets, m.kind, m.covered, m.questions, m.perArm).measurable;
    });
    for (const trigger of [...this.memory.ready.values()]) await this.makeAttempt(this.memory.realTrigger(trigger));
  }

  private async makeAttempt(trigger: Trigger) {
    const view = this.store.snapshot();
    const rules = this.store.rules();
    const history = this.memory.history(trigger);
    const previous = history.map(row => row.proposal.patches);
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
    const diagnosis = diagnoseFromTemplate(trigger, evidence, page, testMessages, related);
    const candidates = groundedCandidates(diagnosis, trigger, view, rules, previous);
    const state = { trigger, catalogSignature: this.catalogSignature(trigger, view),
      coveredFacts: diagnosis.facets.filter(f => f.grounded).map(f => f.key) };
    if (!candidates.length) {
      this.memory.record({ type: 'blocked', state: { ...state, status: 'exhausted', reason: 'No untried grounded candidate remains.' } });
      return;
    }
    let index = 0;
    let hypothesis: string | undefined;
    let planner: Attempt['planner'] = 'catalog';
    if (this.model.enabled) {
      try {
        const choice = await this.model.json<{ index: number; rootCause: string; hypothesis: string }>(
          plannerPrompt,
          JSON.stringify({ evidence: diagnosis.evidence, page, candidates, rules, previous: history.slice(-8).map(row => ({
            hypothesis: row.proposal.hypothesis, evaluations: row.evaluations, verdict: row.verdict, lesson: row.lesson })) }), this.model.agentRoutes ? { route: 'codex', schema: plannerSchema } : undefined);
        if (!Number.isInteger(choice.index) || !candidates[choice.index] || typeof choice.rootCause !== 'string' ||
            !choice.rootCause.trim() || typeof choice.hypothesis !== 'string' || !choice.hypothesis.trim()) throw new Error('Invalid plan');
        // Preserve buyer-ranked description coverage and visible changes ahead of FAQs.
        const rank = (i: number) => candidates[i].some(p => p.type !== 'add_faq');
        if (trigger.topic !== 'product_description_misleading' && rank(choice.index) === rank(0)) index = choice.index;
        diagnosis.rootCause += ' ' + choice.rootCause.trim().slice(0, 400);
        hypothesis = choice.hypothesis.trim().slice(0, 700);
        planner = this.model.agentRoutes ? 'codex_astra' : 'model';
      } catch { planner = 'catalog_after_error'; }
    }
    const proposal = proposeFromTemplate(diagnosis, trigger, view, history.length + 1, rules, previous, index);
    if (hypothesis) proposal.hypothesis = hypothesis;
    if (proposal.patches.some(p => p.type === 'update_content' && [...this.memory.active.values()]
      .some(row => row.proposal.patches.some(other => other.type === 'update_content' &&
        other.productId === p.productId && other.payload.field === p.payload.field)))) return;
    const { verdict, by: rulesCheckedBy } = await this.check(proposal, view, rules);
    if (view.versionId !== this.store.snapshot().versionId) {
      return; // The queued version event will plan against the updated page.
    }
    const perArm = 2 * Number(process.env.SHLOOP_BUYERS_PER_ARM ?? rules.decision.buyersPerArm);
    const measurement = measureProposal(proposal, view, this.events(), perArm);
    proposal.hypothesis += ' ' + measurement.hypothesis;
    if (verdict.status === 'pass' && !measurement.measurable) {
      this.memory.record({ type: 'blocked', state: { ...state, status: 'not_measurable', measurement,
        reason: measurement.sessions ? 'Predicted change is below the two-look detection threshold.' : measurement.hypothesis } });
      return;
    }
    this.memory.record({ type: 'attempt', row: { proposal, verdict, baseVersion: view.versionId, planner, rulesCheckedBy, measurement } });
    this.bus.emit(verdict.status === 'pass' ? EVENTS.proposalValidated : EVENTS.proposalRejected, { proposal, verdict });
  }

  private async check(proposal: Proposal, view: StoreView, rules: Rules):
    Promise<{ verdict: Verdict; by: NonNullable<Attempt['rulesCheckedBy']> }> {
    const unknown = unverifiedSellerNotes(rules);
    const instructions = this.model.agentRoutes
      ? [...new Set((rules.merchantNotes ?? '').split(/(?<=[.!?])\s+|\n+/).map(s => s.trim()).filter(Boolean))] : unknown;
    if (instructions.length && this.model.enabled) {
      try {
        const reply = await this.model.json<{ assessments: { instruction: string; allowed: boolean }[] }>(
          sellerPrompt, JSON.stringify({ instructions, patches: proposal.patches, catalog: view.products, rules }),
          this.model.agentRoutes ? { route: 'codex', schema: sellerSchema } : undefined);
        if (!Array.isArray(reply?.assessments)) throw new Error('Missing seller assessments');
        const verdict = validateProposal(proposal, view, rules, reply.assessments);
        for (const note of instructions) {
          const matches = reply.assessments.filter(a => a?.instruction === note);
          if (matches.length !== 1 || matches[0].allowed !== true) {
            verdict.status = 'fail';
            const violation = 'Seller rule did not pass: ' + note;
            if (!verdict.violations.includes(violation)) verdict.violations.push(violation);
          }
        }
        return { verdict, by: this.model.agentRoutes ? 'codex_astra' : 'model' };
      } catch {
        this.log.warn('Written seller instructions could not be verified by the model');
        return { verdict: validateProposal(proposal, view, rules), by: 'catalog_after_error' };
      }
    }
    return { verdict: validateProposal(proposal, view, rules), by: 'catalog' };
  }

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
    if (this.memory.blocked.size) return this.serial(() => this.drain()).catch(error => this.report(error));
  }

  @OnEvent(EVENTS.versionCreated)
  onCatalog() { return this.serial(() => this.drain()).catch(error => this.report(error)); }

  tags() { return [...this.memory.messages.values()].flatMap(item => item.tags); }

  @OnEvent(EVENTS.questionAsked)
  onQuestion({ message }: EventPayloads[typeof EVENTS.questionAsked]) {
    if (!isRealBuyer(message)) return this.serial(() => this.observe([message])).catch(error => this.report(error));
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
    return this.serial(async () => {
      const row = this.memory.attempts.get(result.proposalId);
      if (!row || row.lesson || row.experimentId !== result.id) return;
      const version = result.decision.outcome === 'promote'
        ? this.store.versions().find(v => v.reason === 'experiment ' + result.id + ' promoted') : undefined;
      this.memory.record({ type: 'outcome', id: result.proposalId, lesson: { experimentId: result.id,
        comparison: result.comparison, decision: result.decision, finished: result.finished, target: result.target,
        controlVersionId: result.controlVersionId, publishedVersionId: version?.id, at: result.at,
        takeaway: result.decision.reasons.join(' '), reviewedBy: 'metrics', reviewPending: this.model.enabled || undefined } });
      if (this.model.enabled) await this.review(row);
      await this.drain();
    }).catch(error => this.report(error));
  }

  private async review(row: Attempt) {
    const lesson = row.lesson!;
    let takeaway = lesson.decision.reasons.join(' ');
    let by: NonNullable<NonNullable<Attempt['lesson']>['reviewedBy']> = 'metrics';
    if (this.model.enabled) {
      try {
        const result = await this.model.json<{ takeaway: string }>(
          lessonPrompt,
          JSON.stringify({ diagnosis: row.proposal.diagnosis, hypothesis: row.proposal.hypothesis,
            patches: row.proposal.patches, evaluations: row.evaluations, lesson }), this.model.agentRoutes ? { route: 'codex', schema: lessonSchema } : undefined);
        if (typeof result?.takeaway !== 'string' || !result.takeaway.trim()) throw new Error('Empty trial review');
        takeaway = result.takeaway.trim().slice(0, 1200);
        by = this.model.agentRoutes ? 'codex_astra' : 'model';
      } catch { by = 'metrics_after_error'; }
    }
    this.memory.record({ type: 'review', id: row.proposal.id, takeaway, by });
  }
}
