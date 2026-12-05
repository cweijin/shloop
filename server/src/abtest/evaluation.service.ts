import { Inject, Injectable } from '@nestjs/common';
import { EventBusService } from '../common/event-bus.service.js';
import { AnalyticsApi, EVALUATION_LOOKS, EVENTS, type DecisionRule, type Evaluation, type Experiment,
  type ShopEvent } from '../contracts/index.js';
import { finishedPerArm, lookCohort } from './logic/progress.js';
import { offerQuestionScope } from './logic/targets.js';

@Injectable()
export class EvaluationService {
  constructor(@Inject(AnalyticsApi) private readonly analytics: AnalyticsApi,
    @Inject(EventBusService) private readonly bus: EventBusService) {}

  check(experiment: Experiment, events: ShopEvent[], targets: string[], rules: DecisionRule, audience: ReadonlySet<string>) {
    if (experiment.status !== 'running') return;
    const history = experiment.evaluations ??= [];
    experiment.finished = finishedPerArm(events);
    const available = Math.min(experiment.finished.A, experiment.finished.B);
    for (let look = history.length + 1; look <= EVALUATION_LOOKS; look++) {
      const required = experiment.target * look;
      if (available < required) return;
      experiment.status = 'evaluating';
      let evaluation: Evaluation;
      try {
        const cohort = lookCohort(events, required);
        const scope = experiment.kind === 'conversion' ? offerQuestionScope(cohort, targets, audience) : { events: cohort, targets };
        const comparison = this.analytics.compare(scope.events, experiment.kind, scope.targets);
        const decision = this.analytics.decide(comparison, rules);
        evaluation = { look, alpha: rules.alpha / EVALUATION_LOOKS, comparison, decision,
          final: decision.outcome !== 'hold' || look === EVALUATION_LOOKS };
      } catch (error) {
        experiment.status = 'running';
        throw error; // the next append retries the same frozen cohort
      }
      const { comparison, decision, final } = evaluation;
      history.push(evaluation);
      experiment.comparison = comparison;
      experiment.decision = decision;
      if (final) {
        const status = { promote: 'promoted', demote: 'demoted', hold: 'held' } as const;
        experiment.status = status[decision.outcome];
        experiment.finishedAt = new Date().toISOString();
      }
      this.bus.emit(EVENTS.experimentEvaluated, { experiment, ...evaluation });
      if (final) {
        this.bus.emit(EVENTS.experimentDecided, { experiment, decision });
        return;
      }
      experiment.status = 'running';
    }
  }
}
