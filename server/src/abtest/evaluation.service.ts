import { Inject, Injectable } from '@nestjs/common';
import { AnalyticsApi, EVALUATION_LOOKS, type DecisionRule, type Evaluation, type Experiment,
  type ShopEvent } from '../contracts/index.js';
import { lookCohort } from './logic/progress.js';
import { offerQuestionScope } from './logic/targets.js';

@Injectable()
export class EvaluationService {
  constructor(@Inject(AnalyticsApi) private readonly analytics: AnalyticsApi) {}

  *looks(experiment: Experiment, events: ShopEvent[], targets: string[], rules: DecisionRule,
    audience: ReadonlySet<string>): Generator<Evaluation> {
    const available = Math.min(experiment.finished.A, experiment.finished.B);
    for (let look = (experiment.evaluations?.length ?? 0) + 1; look <= EVALUATION_LOOKS; look++) {
      const required = experiment.target * look;
      if (available < required) return;
      const cohort = lookCohort(events, required);
      const scope = experiment.kind === 'conversion' ? offerQuestionScope(cohort, targets, audience) : { events: cohort, targets };
      const comparison = this.analytics.compare(scope.events, experiment.kind, scope.targets);
      const decision = this.analytics.decide(comparison, rules);
      const final = decision.outcome !== 'hold' || look === EVALUATION_LOOKS;
      yield { look, alpha: rules.alpha / EVALUATION_LOOKS, comparison, decision, final };
      if (final) return;
    }
  }
}
