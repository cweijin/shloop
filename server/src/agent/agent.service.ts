import { ConflictException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { EventBusService } from '../common/event-bus.service.js';
import { StoreApi, EVENTS, type EventPayloads, type Message, type Proposal, type Verdict } from '../contracts/index.js';
import { diagnoseFromTemplate } from './logic/diagnose.js';
import { proposeFromTemplate } from './logic/propose.js';
import { tagByKeywords } from './logic/tagger.js';
import { TriggerCounter } from './logic/trigger.js';
import { validateProposal } from './logic/validate.js';

@Injectable()
export class AgentService {
  private readonly messages = new Map<string, Message>();
  private readonly counter = new TriggerCounter(Number(process.env.SHLOOP_THRESHOLD || 5));
  private readonly suggestions: { proposal: Proposal; verdict: Verdict }[] = [];
  private readonly held = new Set<string | null>();

  constructor(@Inject(StoreApi) private readonly store: StoreApi,
    @Inject(EventBusService) private readonly bus: EventBusService) {}

  ingest(messages: Message[]) {
    const view = this.store.snapshot();
    for (const message of messages) {
      if (this.messages.has(message.id)) continue;
      const tags = tagByKeywords(message, view.products);
      this.messages.set(message.id, message);
      for (const tag of tags) {
        if (tag.topic === 'none' || this.held.has(tag.productId)) continue;
        const trigger = this.counter.add(tag);
        if (!trigger) continue;
        const evidence = trigger.messageIds.flatMap(id => this.messages.get(id) ?? []);
        const product = view.products.find(p => p.id === trigger.productId);
        const diagnosis = diagnoseFromTemplate(trigger, evidence, product);
        const previous = this.suggestions.filter(({ proposal: p }) =>
          p.trigger.productId === trigger.productId && p.trigger.topic === trigger.topic);
        const proposal = proposeFromTemplate(diagnosis, trigger, view, previous.length + 1);
        const verdict = validateProposal(proposal, view, this.store.rules());
        const entry = { proposal, verdict };
        this.suggestions.push(entry);
        const event = { pass: EVENTS.proposalValidated, needs_approval: EVENTS.proposalNeedsApproval,
          fail: EVENTS.proposalRejected }[verdict.status];
        this.bus.emit(event, entry);
      }
    }
    return this.proposals();
  }

  topics() { return this.messages.size ? this.counter.counts() : []; }
  proposals() { return this.suggestions.slice(); }

  approve(id: string) {
    const entry = this.suggestions.find(e => e.proposal.id === id);
    if (!entry) throw new NotFoundException('Unknown proposal');
    if (entry.verdict.status === 'fail') throw new ConflictException('Proposal failed validation');
    if (entry.verdict.status === 'needs_approval') {
      entry.verdict = { ...entry.verdict, status: 'pass' };
      this.bus.emit(EVENTS.proposalValidated, entry);
    }
    return entry;
  }

  @OnEvent(EVENTS.questionAsked)
  onQuestion({ message }: EventPayloads[typeof EVENTS.questionAsked]) {
    try { this.ingest([message]); } catch (error) { Logger.error(error, AgentService.name); }
  }

  @OnEvent(EVENTS.experimentStarted)
  onStart({ experiment }: EventPayloads[typeof EVENTS.experimentStarted]) {
    try { this.held.add(experiment.proposal.trigger.productId); }
    catch (error) { Logger.error(error, AgentService.name); }
  }

  @OnEvent(EVENTS.experimentDecided)
  onDecision({ experiment, decision }: EventPayloads[typeof EVENTS.experimentDecided]) {
    try {
      const { productId, topic } = experiment.proposal.trigger;
      this.held.delete(productId);
      if (decision.outcome === 'demote') this.counter.reset(productId, topic);
    } catch (error) { Logger.error(error, AgentService.name); }
  }
}
