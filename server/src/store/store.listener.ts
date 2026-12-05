import { Inject, Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { StoreApi, EVENTS, type EventPayloads } from '../contracts/index.js';

@Injectable()
export class StoreListener {
  private readonly handledPromotions = new Set<string>();

  constructor(@Inject(StoreApi) private readonly store: StoreApi) {}

  @OnEvent(EVENTS.experimentDecided)
  onDecision({ decision, experiment }: EventPayloads[typeof EVENTS.experimentDecided]) {
    if (decision.outcome !== 'promote' || this.handledPromotions.has(experiment.id)) return;
    try {
      const reason = 'experiment ' + experiment.id + ' promoted';
      if (this.store.versions().some(version => version.reason === reason)) {
        this.handledPromotions.add(experiment.id);
        return;
      }
      const liveVersionId = this.store.snapshot().versionId;
      if (liveVersionId === experiment.controlVersionId) {
        this.store.apply(experiment.proposal.patches, reason);
      } else {
        Logger.warn(
          `Skipped promotion for ${experiment.id}: tested ${experiment.controlVersionId}, live ${liveVersionId}. Start a fresh experiment.`,
          StoreListener.name,
        );
      }
      this.handledPromotions.add(experiment.id);
    } catch (error) { Logger.error(error, StoreListener.name); }
  }
}
