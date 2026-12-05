import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { EventBusService } from '../common/event-bus.service.js';
import { EVENTS, ShopEventStore, type ShopEvent, type ShopEventInput, type ShopEventType } from '../contracts/index.js';
import { askToMessage } from './logic/ask-to-message.js';
import { parseEvent } from './logic/parse-event.js';

@Injectable()
export class TrackingService implements ShopEventStore {
  private readonly file = resolve(process.env.SHLOOP_STATE_DIR ?? resolve(import.meta.dirname, '../../../state'), 'shop-events.jsonl');
  private readonly events: ShopEvent[] = existsSync(this.file)
    ? readFileSync(this.file, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line)) : [];
  private readonly finished = new Map<string, string | null>();
  private readonly offsetAfterId = new Map<string, number>();

  constructor(@Inject(EventBusService) private readonly bus: EventBusService) {
    for (const [index, e] of this.events.entries()) {
      this.offsetAfterId.set(e.id, index + 1);
      if ((e.type === 'buy' || e.type === 'leave') && !this.finished.has(e.sessionId)) {
        this.finished.set(e.sessionId, e.experimentId);
      }
    }
  }

  append(inputs: ShopEventInput[], oncePerSession = false) {
    const accepted: ShopEvent[] = [];
    const finishedInBatch = new Map<string, string | null>();
    const experimentIds = new Set<string>();
    let skipped = 0;
    const rejected: { index: number; error: string }[] = [];
    inputs.forEach((input, index) => {
      const parsed = parseEvent(input);
      if ('error' in parsed) rejected.push({ index, error: parsed.error });
      else {
        const event = parsed.ok;
        const storedExperiment = finishedInBatch.has(event.sessionId)
          ? finishedInBatch.get(event.sessionId) : this.finished.get(event.sessionId);
        if (oncePerSession && storedExperiment !== undefined) {
          skipped++;
          // A replay can retry evaluation even if the shopper now has a different assignment.
          if (storedExperiment !== null) experimentIds.add(storedExperiment);
          return;
        }
        if (event.experimentId !== null) experimentIds.add(event.experimentId);
        if (storedExperiment === undefined && (event.type === 'buy' || event.type === 'leave')) {
          finishedInBatch.set(event.sessionId, event.experimentId);
        }
        accepted.push({ ...event, id: 'event_' + randomUUID().replaceAll('-', '_'), at: event.at ?? new Date().toISOString() });
      }
    });
    if (accepted.length) {
      mkdirSync(dirname(this.file), { recursive: true });
      appendFileSync(this.file, accepted.map(event => JSON.stringify(event) + '\n').join(''));
      for (const event of accepted) {
        this.events.push(event);
        this.offsetAfterId.set(event.id, this.events.length);
      }
      for (const [session, experiment] of finishedInBatch) this.finished.set(session, experiment);
      for (const event of accepted) {
        if (event.type !== 'ask') continue;
        const message = askToMessage(event);
        if (message) this.bus.emit(EVENTS.questionAsked, { message });
      }
    }
    if (accepted.length || experimentIds.size) {
      this.bus.emit(EVENTS.eventsAppended, { count: accepted.length, experimentIds: [...experimentIds] });
    }
    return { accepted, rejected, ...(oncePerSession ? { skipped } : {}) };
  }

  list(filter: { experimentId?: string; type?: ShopEventType; limit?: number } = {}) {
    const matches = this.events.filter(e => (!filter.experimentId || e.experimentId === filter.experimentId)
      && (!filter.type || e.type === filter.type));
    return filter.limit === undefined ? matches : matches.slice(0, filter.limit);
  }

  changes(after: string | undefined, limit: number) {
    const start = after === undefined ? 0 : this.offsetAfterId.get(after);
    return start === undefined ? null : this.events.slice(start, start + limit);
  }
}
