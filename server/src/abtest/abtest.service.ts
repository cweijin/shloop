import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { randomUUID } from 'node:crypto';
import { EventBusService } from '../common/event-bus.service.js';
import { AnalyticsApi, StoreApi, ShopEventStore, EVENTS, type EventPayloads, type Experiment,
  type Arm, type Proposal, type StoreView } from '../contracts/index.js';
import { assignArm } from './logic/assign.js';
import { testKind } from './logic/kind.js';
import { finishedPerArm } from './logic/progress.js';

@Injectable()
export class AbtestService {
  private readonly experiments = new Map<string, Experiment>();
  private readonly views = new Map<string, Record<Arm, StoreView>>();
  private readonly queue: Proposal[] = [];
  private running?: Experiment;

  constructor(@Inject(StoreApi) private readonly store: StoreApi,
    @Inject(AnalyticsApi) private readonly analytics: AnalyticsApi,
    @Inject(ShopEventStore) private readonly events: ShopEventStore,
    @Inject(EventBusService) private readonly bus: EventBusService) {}

  @OnEvent(EVENTS.proposalValidated)
  onProposal({ proposal }: EventPayloads[typeof EVENTS.proposalValidated]) {
    try {
      if (this.running) this.queue.push(proposal);
      else this.start(proposal);
    } catch (error) { Logger.error(error, AbtestService.name); }
  }

  private start(proposal: Proposal) {
    const kind = testKind(proposal.patches);
    const A = this.store.snapshot();
    const B = this.store.preview(proposal.patches);
    const experiment: Experiment = {
      id: 'exp_' + randomUUID().replaceAll('-', '_'), proposal, kind, controlVersionId: A.versionId,
      target: Number(process.env.SHLOOP_BUYERS_PER_ARM || this.store.rules().decision.buyersPerArm),
      status: 'running', finished: { A: 0, B: 0 }, comparison: null, decision: null,
      startedAt: new Date().toISOString(), finishedAt: null,
    };
    this.views.set(experiment.id, { A, B });
    this.experiments.set(experiment.id, experiment);
    this.running = experiment;
    this.bus.emit(EVENTS.experimentStarted, { experiment });
  }

  @OnEvent(EVENTS.eventsAppended)
  onEvents({ experimentIds }: EventPayloads[typeof EVENTS.eventsAppended]) {
    try {
      const experiment = this.running;
      if (!experiment || !experimentIds.includes(experiment.id)) return;
      const events = this.events.list({ experimentId: experiment.id });
      experiment.finished = finishedPerArm(events);
      if (experiment.finished.A < experiment.target || experiment.finished.B < experiment.target) return;
      const comparison = this.analytics.compare(events, experiment.kind);
      const decision = this.analytics.decide(comparison, this.store.rules().decision);
      const status = { promote: 'promoted', demote: 'demoted', hold: 'held' } as const;
      Object.assign(experiment, { comparison, decision, status: status[decision.outcome],
        finishedAt: new Date().toISOString() });
      this.bus.emit(EVENTS.experimentDecided, { experiment, decision });
      this.running = undefined;
      const next = this.queue.shift();
      if (next) this.start(next);
    } catch (error) { Logger.error(error, AbtestService.name); }
  }

  assign(sessionId: string) {
    if (!this.running) return null;
    return { experimentId: this.running.id, arm: assignArm(sessionId, this.running.id) };
  }

  list() { return [...this.experiments.values()]; }
  get(id: string) {
    const experiment = this.experiments.get(id);
    if (!experiment) throw new NotFoundException('Unknown experiment');
    return experiment;
  }

  storeFor(id: string, arm: Arm) {
    const views = this.views.get(id);
    if (!views) throw new NotFoundException('Unknown experiment');
    return views[arm];
  }

  eventsFor(id: string) {
    this.get(id);
    return this.events.list({ experimentId: id });
  }
}
