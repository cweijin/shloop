import { BadRequestException, ConflictException, Inject, Injectable, Logger, NotFoundException, type OnApplicationBootstrap } from '@nestjs/common';
import { isDeepStrictEqual } from 'node:util';
import { EventEmitter2, EventEmitterReadinessWatcher, OnEvent } from '@nestjs/event-emitter';
import { EXPERIMENT_BOOT, newExperimentBoot } from './experiment-boot.js';
import { EventBusService } from '../common/event-bus.service.js';
import { StoreApi, ShopEventStore, EVENTS, type Evaluation, type EventPayloads, type Experiment,
  type Arm, type Proposal, type StoreView } from '../contracts/index.js';
import type { Arrival } from './assignments.js';
import type { JudgingCounts } from './page-answers.service.js';
import { EvaluationService } from './evaluation.service.js';
import { ExperimentJournal, type LiveTest } from './experiment-journal.js';
import { testKind } from './logic/kind.js';
import { finishedPerArm } from './logic/progress.js';
import { audience, overlap, testedPagesChanged, testTargets } from './logic/targets.js';

interface TestScope { control: StoreView; products: Set<string> }

@Injectable()
export class AbtestService implements OnApplicationBootstrap {
  private readonly journal: ExperimentJournal;
  private readonly audiences = new Map<string, Set<string>>();
  private sequence = 0;

  constructor(@Inject(StoreApi) private readonly store: StoreApi,
    @Inject(EvaluationService) private readonly evaluation: EvaluationService,
    @Inject(ShopEventStore) private readonly events: ShopEventStore,
    @Inject(EventBusService) private readonly bus: EventBusService,
    @Inject(EventEmitter2) private readonly emitter: EventEmitter2,
    @Inject(EventEmitterReadinessWatcher) private readonly listeners: EventEmitterReadinessWatcher,
    @Inject(EXPERIMENT_BOOT) private readonly boot: string = newExperimentBoot()) {
    this.journal = new ExperimentJournal(store.snapshot().store.id);
    for (const test of this.journal.tests.values()) {
      if (test.experiment.status === 'running') {
        this.audiences.set(test.experiment.id, this.scopeFor(test, test.views!.A).products);
      }
    }
  }

  onApplicationBootstrap() {
    // The emitter can register listeners in a later module's bootstrap hook.
    void this.listeners.waitUntilReady().then(() => {
      for (const test of [...this.journal.tests.values()]) {
        const { experiment } = test;
        if (experiment.status !== 'running' && !this.journal.pending.has(experiment.id)) continue;
        // Cover a crash immediately after saving a start or a look but before its listener ran.
        this.bus.emit(EVENTS.experimentStarted, { experiment });
        for (const look of experiment.evaluations ?? []) {
          this.bus.emit(EVENTS.experimentEvaluated, { experiment, ...look });
        }
        if (experiment.finishedAt && experiment.decision && this.canReplayDecision(test)) {
          this.deliverDecision(experiment);
        }
      }
      this.reconcileCatalog(true);
      this.startReady();
      // Tracking commits before notifying the evaluator. Catch up unmeasured traffic only.
      this.onEvents({ count: 0, experimentIds: [...this.audiences.keys()] });
    }).catch(error => Logger.error(error, AbtestService.name));
  }

  private canReplayDecision(test: LiveTest) {
    if (test.experiment.decision?.outcome !== 'promote') return true;
    const control = this.store.snapshot();
    if (control.versionId !== test.experiment.controlVersionId) return true; // The store already guards changed versions.
    const frozen = test.views!.A;
    if (!testedPagesChanged(frozen, control, this.scopeFor(test, frozen).products, this.scopeFor(test, control).products)) return true;
    // A replaced pack can reuse v0. Preserve the frozen verdict and pending delivery until its baseline is restored.
    Logger.error('Cannot replay promotion on changed test pages for ' + test.experiment.id, AbtestService.name);
    return false;
  }

  private deliverDecision(experiment: Experiment) {
    const payload: EventPayloads[typeof EVENTS.experimentDecided] = { experiment, decision: experiment.decision! };
    // The agent queues asynchronous work. Keep the decision pending until subscribers settle.
    void this.emitter.emitAsync(EVENTS.experimentDecided, payload, EVENTS.experimentDecided)
      .then(() => this.journal.delivered(experiment.id))
      .catch(error => Logger.error(error, AbtestService.name));
  }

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
    while (this.journal.tests.has(id) || this.events.list({ experimentId: id, limit: 1 }).length);
    const experiment: Experiment = { id, proposal, kind: testKind(proposal.patches),
      controlVersionId: this.store.snapshot().versionId, target, finished: { A: 0, B: 0 },
      status: 'queued', startedAt: new Date().toISOString(), finishedAt: null,
      comparison: null, decision: null, evaluations: [] };
    const test = { experiment, targets: testTargets(proposal.patches), rule };
    if (!this.startIfFree(test)) this.journal.save(test);
    return this.journal.tests.get(id)!.experiment;
  }

  private scopeFor(test: LiveTest, control = this.store.snapshot()): TestScope {
    return { control, products: audience(test.targets, control, test.experiment.proposal.patches) };
  }

  private saveRunning(test: LiveTest, { control, products }: TestScope) {
    const experiment: Experiment = { ...test.experiment, status: 'running', controlVersionId: control.versionId,
      startedAt: test.experiment.status === 'queued' ? new Date().toISOString() : test.experiment.startedAt };
    const views = { A: control, B: this.store.preview(experiment.proposal.patches) };
    this.journal.save({ ...test, experiment, views });
    this.audiences.set(experiment.id, products);
    return experiment;
  }

  @OnEvent(EVENTS.versionCreated)
  private reconcileActiveTests() { this.reconcileCatalog(false); }

  private reconcileCatalog(restoring: boolean) {
    if (!this.audiences.size) return;
    // Restore selects an existing version without emitting versionCreated.
    const control = this.store.snapshot();
    let released = false;
    for (const [id, products] of this.audiences) {
      const test = this.journal.tests.get(id)!;
      const { experiment } = test;
      if (experiment.status !== 'running') continue;
      if (experiment.controlVersionId === control.versionId && (!restoring || isDeepStrictEqual(test.views!.A, control))) continue;
      let reason = 'Tested product pages changed';
      try {
        const scope = this.scopeFor(test, control);
        if (!testedPagesChanged(test.views!.A, control, products, scope.products)) {
          this.saveRunning(test, scope);
          continue;
        }
      } catch (error) {
        Logger.error(error, AbtestService.name);
        reason = 'Could not rebuild the experiment preview';
      }
      this.invalidate(test, reason + ' at store version ' + control.versionId);
      released = true;
    }
    if (released) this.startReady();
  }

  private invalidate(test: LiveTest, reason: string) {
    const experiment: Experiment = { ...test.experiment, status: 'held', finishedAt: new Date().toISOString(),
      decision: { outcome: 'hold', reasons: [reason] } };
    this.release(experiment.id, experiment);
    this.deliverDecision(experiment);
  }

  private release(id: string, terminalExperiment: Experiment) {
    const test = this.journal.tests.get(id)!;
    this.journal.save({ ...test, experiment: terminalExperiment });
    this.audiences.delete(id);
  }

  private startIfFree(test: LiveTest) {
    const scope = this.scopeFor(test);
    if ([...this.audiences.values()].some(active => overlap(scope.products, active))) return false;
    const experiment = this.saveRunning(test, scope);
    this.bus.emit(EVENTS.experimentStarted, { experiment });
    return true;
  }

  private startReady() {
    for (const test of this.journal.tests.values()) {
      if (test.experiment.status !== 'queued') continue;
      try { this.startIfFree(test); } catch (error) { Logger.error(error, AbtestService.name); }
    }
  }

  @OnEvent(EVENTS.eventsAppended)
  onEvents({ experimentIds }: EventPayloads[typeof EVENTS.eventsAppended]) {
    this.reconcileActiveTests();
    for (const id of experimentIds) {
      const test = this.journal.tests.get(id);
      if (test?.experiment.status !== 'running') continue;
      try {
        const events = this.events.list({ experimentId: id });
        test.experiment.finished = finishedPerArm(events);
        const looks = this.evaluation.looks(test.experiment, events, test.targets, test.rule, this.audiences.get(id)!);
        for (const look of looks) this.recordLook(id, look);
      } catch (error) { Logger.error(error, AbtestService.name); }
    }
  }

  private recordLook(id: string, look: Evaluation) {
    const test = this.journal.tests.get(id)!;
    const { comparison, decision, final } = look;
    const status = { promote: 'promoted', demote: 'demoted', hold: 'held' } as const;
    const experiment: Experiment = { ...test.experiment, comparison, decision,
      evaluations: [...(test.experiment.evaluations ?? []), look],
      status: final ? status[decision.outcome] : 'running',
      finishedAt: final ? new Date().toISOString() : null };
    if (final) this.release(id, experiment);
    else this.journal.save({ ...test, experiment });
    this.bus.emit(EVENTS.experimentEvaluated, { experiment, ...look });
    if (final) {
      this.deliverDecision(experiment);
      this.startReady();
    }
  }

  assign(arrival: Arrival) {
    return this.assignMany([arrival])[0];
  }

  assignMany(arrivals: Arrival[]) {
    this.reconcileActiveTests();
    return this.journal.assignments.assignMany(arrivals, this.audiences, buyers => this.journal.assigned(buyers));
  }

  list() {
    this.reconcileActiveTests();
    return [...this.journal.tests.values()].map(test => test.experiment);
  }
  private find(id: string) {
    this.reconcileActiveTests();
    const test = this.journal.tests.get(id);
    if (!test) throw new NotFoundException('Unknown experiment');
    return test;
  }
  get(id: string) { return this.find(id).experiment; }

  storeFor(id: string, arm: Arm) {
    const { views } = this.find(id);
    if (!views) throw new ConflictException('Experiment is queued');
    return views[arm];
  }

  judgingFor(id: string) {
    if (this.find(id).experiment.status !== 'running') throw new ConflictException('Experiment is not running');
    return { id, stop: (errorClass: string, judging: JudgingCounts) => {
      const current = this.journal.tests.get(id)!.experiment;
      if (current.status !== 'running') return;
      const stopped: Experiment = { ...current, status: 'model_failed', finishedAt: new Date().toISOString(), decision: null, judging,
        modelFailure: { status: 'model_failed', stage: 'page_judgment', errorClass } };
      this.release(id, stopped);
      this.startReady();
    } };
  }

  eventsFor(id: string) {
    this.find(id);
    return this.events.list({ experimentId: id });
  }
}
