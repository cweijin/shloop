import { Inject, Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { StoreApi, EVENTS, type EventPayloads } from '../contracts/index.js';

@Injectable()
export class StoreListener {
  private readonly published = new Set<string>();

  constructor(@Inject(StoreApi) private readonly store: StoreApi) {}

  @OnEvent(EVENTS.experimentDecided)
  onDecision({ decision, experiment }: EventPayloads[typeof EVENTS.experimentDecided]) {
    try {
      if (decision.outcome === 'promote' && !this.published.has(experiment.id)) {
        this.store.apply(experiment.proposal.patches, 'experiment ' + experiment.id + ' promoted');
        this.published.add(experiment.id);
      }
    } catch (error) { Logger.error(error, StoreListener.name); }
  }
}
