import { Inject, Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { StoreApi, EVENTS, type EventPayloads } from '../contracts/index.js';

@Injectable()
export class StoreListener {
  constructor(@Inject(StoreApi) private readonly store: StoreApi) {}

  @OnEvent(EVENTS.experimentDecided)
  onDecision({ decision, experiment }: EventPayloads[typeof EVENTS.experimentDecided]) {
    try {
      if (decision.outcome === 'promote') {
        this.store.apply(experiment.proposal.patches, 'experiment ' + experiment.id + ' promoted');
      }
    } catch (error) { Logger.error(error, StoreListener.name); }
  }
}
