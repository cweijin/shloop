import { BadRequestException, ConflictException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { EXPERIMENT_BOOT, newExperimentBoot } from './experiment-boot.js';
import { EventBusService } from '../common/event-bus.service.js';
import { StoreApi, ShopEventStore, EVENTS, type DecisionRule, type EventPayloads, type Experiment,
  type Arm, type Proposal, type StoreView } from '../contracts/index.js';
import { Assignments, type Arrival } from './assignments.js';
import { EvaluationService } from './evaluation.service.js';
import { testKind } from './logic/kind.js';
import { audience, overlap, testedPagesChanged, testTargets } from './logic/targets.js';
import type { JudgingTrial } from './page-answers.service.js';

interface LiveTest {
  experiment: Experiment;
  judging: JudgingTrial['judging'];
  modelFailure?: { status: 'model_failed'; stage: 'page_judgment'; errorClass: string };
  targets: string[];
  rule: DecisionRule;
  views?: Record<Arm, StoreView>;
}

interface TestScope { control: StoreView; products: Set<string> }

@Injectable()
export class AbtestService {
  private readonly tests = new Map<string, LiveTest>();
  private readonly audiences = new Map<string, Set<string>>();
  private readonly assignments = new Assignments();
  private sequence = 0;

  constructor(@Inject(StoreApi) private readonly store: StoreApi,
    @Inject(EvaluationService) private readonly evaluation: EvaluationService,
    @Inject(ShopEventStore) private readonly events: ShopEventStore,
    @Inject(EventBusService) private readonly bus: EventBusService,
    @Inject(EXPERIMENT_BOOT) private readonly boot: string = newExperimentBoot()) {}

  @OnEvent(EVENTS.proposalValidated)
  onProposal({ proposal }: EventPayloads[typeof EVENTS.proposalValidated]) {
    try { this.create(proposal); } catch (error) { Logger.error(error, AbtestService.name); }
  }

  create(proposal: Proposal) {
    const prior = this.list().find(e => e.proposal.id === proposal.id);
    if (prior) return prior;
    if (!proposal.patches.length) throw new BadRequestException('Expected at least one store patch');
    const rule = { ...this.store.rules().decision };
    const target = Number(process.env.SHLOOP_BUYERS_PER_ARM ?? rule.buyersPerArm);
    if (!Number.isSafeInteger(target) || target <= 0 || !Number.isSafeInteger(target * 2)) {
      throw new Error('Finished shoppers per arm must be a positive safe integer for both looks');
    }
    let id: string;
    do { id = 'exp_' + this.boot + '_' + String(++this.sequence).padStart(3, '0'); }
    while (this.events.list({ experimentId: id, limit: 1 }).length);
    const experiment: Experiment = { id, proposal, kind: testKind(proposal.patches),
      controlVersionId: this.store.snapshot().versionId, target, finished: { A: 0, B: 0 },
      status: 'queued', startedAt: new Date().toISOString(), finishedAt: null,
      comparison: null, decision: null, evaluations: [] };
    const test: LiveTest = { experiment, targets: testTargets(proposal.patches), rule, judging: { astra: 0, keywords: 0, failures: 0 } };
    this.tests.set(id, test);
    try { this.startIfFree(test); }
    catch (error) {
      if (experiment.status === 'queued') this.tests.delete(id);
      throw error;
    }
    return experiment;
  }

  private scopeFor(test: LiveTest, control = this.store.snapshot()): TestScope {
    return { control, products: audience(test.targets, control, test.experiment.proposal.patches) };
  }

  private refresh(test: LiveTest, { control, products }: TestScope) {
    const B = this.store.preview(test.experiment.proposal.patches);
    test.views = { A: control, B };
    test.experiment.controlVersionId = control.versionId;
    this.audiences.set(test.experiment.id, products);
  }

  @OnEvent(EVENTS.versionCreated)
  private reconcileActiveTests() {
    if (!this.audiences.size) return;
    // Restore selects an existing version without emitting versionCreated.
    const control = this.store.snapshot();
    let released = false;
    for (const [id, products] of this.audiences) {
      const test = this.tests.get(id)!;
      const { experiment } = test;
      if (experiment.status !== 'running' || experiment.controlVersionId === control.versionId) continue;
      let reason = 'Tested product pages changed';
      try {
        const scope = this.scopeFor(test, control);
        if (!testedPagesChanged(test.views!.A, control, products, scope.products)) {
          this.refresh(test, scope);
          continue;
        }
      } catch (error) {
        Logger.error(error, AbtestService.name);
        reason = 'Could not rebuild the experiment preview';
      }
      this.invalidate(experiment, reason + ' at store version ' + control.versionId);
      released = true;
    }
    if (released) this.startReady();
  }

  private invalidate(experiment: Experiment, reason: string) {
    experiment.status = 'held';
    experiment.finishedAt = new Date().toISOString();
    experiment.decision = { outcome: 'hold', reasons: [reason] };
    this.release(experiment.id);
    this.bus.emit(EVENTS.experimentDecided, { experiment, decision: experiment.decision });
  }

  private release(id: string) {
    this.assignments.release(id);
    this.audiences.delete(id);
  }

  private startIfFree(test: LiveTest) {
    const scope = this.scopeFor(test);
    if ([...this.audiences.values()].some(active => overlap(scope.products, active))) return;
    this.refresh(test, scope);
    test.experiment.status = 'running';
    test.experiment.startedAt = new Date().toISOString();
    this.bus.emit(EVENTS.experimentStarted, { experiment: test.experiment });
  }

  private startReady() {
    for (const test of this.tests.values()) {
      if (test.experiment.status !== 'queued') continue;
      try { this.startIfFree(test); } catch (error) { Logger.error(error, AbtestService.name); }
    }
  }

  @OnEvent(EVENTS.eventsAppended)
  onEvents({ experimentIds }: EventPayloads[typeof EVENTS.eventsAppended]) {
    this.reconcileActiveTests();
    for (const id of experimentIds) {
      const test = this.tests.get(id);
      if (test?.experiment.status !== 'running' || test.modelFailure) continue;
      try {
        const events = this.events.list({ experimentId: id });
        this.evaluation.check(test.experiment, events, test.targets, test.rule, this.audiences.get(id)!);
        if (test.experiment.finishedAt) {
          this.release(id);
          this.startReady();
        }
      } catch (error) { Logger.error(error, AbtestService.name); }
    }
  }

  assign(arrival: Arrival) {
    return this.assignMany([arrival])[0];
  }

  assignMany(arrivals: Arrival[]) {
    this.reconcileActiveTests();
    return arrivals.map(arrival => this.assignments.assign(arrival, this.audiences));
  }

  list() {
    this.reconcileActiveTests();
    return [...this.tests.values()].map(test => this.snapshot(test));
  }
  private find(id: string) {
    this.reconcileActiveTests();
    const test = this.tests.get(id);
    if (!test) throw new NotFoundException('Unknown experiment');
    return test;
  }
  private snapshot(test: LiveTest) {
    return { ...test.experiment, judging: { ...test.judging },
      ...(test.modelFailure && { status: test.modelFailure.status, modelFailure: test.modelFailure }) };
  }
  get(id: string) { return this.snapshot(this.find(id)); }

  judgingFor(id: string): JudgingTrial {
    const test = this.find(id);
    if (test.modelFailure || test.experiment.status !== 'running') throw new ConflictException('Experiment is not running');
    return { id, judging: test.judging, stop: errorClass => {
      if (test.modelFailure || test.experiment.finishedAt) return;
      test.modelFailure = { status: 'model_failed', stage: 'page_judgment', errorClass };
      test.experiment.finishedAt = new Date().toISOString();
      this.release(id);
      this.startReady();
    } };
  }

  storeFor(id: string, arm: Arm) {
    const { views } = this.find(id);
    if (!views) throw new ConflictException('Experiment is queued');
    return views[arm];
  }

  eventsFor(id: string) {
    this.find(id);
    return this.events.list({ experimentId: id });
  }
}
