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
  private readonly finished = new Set(this.events.filter(e => e.type === 'buy' || e.type === 'leave').map(e => e.sessionId));

  constructor(@Inject(EventBusService) private readonly bus: EventBusService) {}

  append(inputs: ShopEventInput[], oncePerSession = false) {
    const accepted: ShopEvent[] = [];
    const finishedInBatch = new Set<string>();
    let skipped = 0;
    const rejected: { index: number; error: string }[] = [];
    inputs.forEach((input, index) => {
      const parsed = parseEvent(input);
      if ('error' in parsed) rejected.push({ index, error: parsed.error });
      else {
        const event = parsed.ok;
        if (oncePerSession && (this.finished.has(event.sessionId) || finishedInBatch.has(event.sessionId))) {
          skipped++;
          return;
        }
        if (event.type === 'buy' || event.type === 'leave') finishedInBatch.add(event.sessionId);
        accepted.push({ ...event, id: 'event_' + randomUUID().replaceAll('-', '_'), at: event.at ?? new Date().toISOString() });
      }
    });
    if (accepted.length) {
      mkdirSync(dirname(this.file), { recursive: true });
      appendFileSync(this.file, accepted.map(event => JSON.stringify(event) + '\n').join(''));
      this.events.push(...accepted);
      for (const session of finishedInBatch) this.finished.add(session);
      for (const event of accepted) {
        if (event.type !== 'ask') continue;
        const message = askToMessage(event);
        if (message) this.bus.emit(EVENTS.questionAsked, { message });
      }
      const ids = accepted.map(event => event.experimentId).filter(id => id !== null);
      this.bus.emit(EVENTS.eventsAppended, { count: accepted.length, experimentIds: [...new Set(ids)] });
    }
    return { accepted, rejected, ...(oncePerSession ? { skipped } : {}) };
  }

  list(filter: { experimentId?: string; type?: ShopEventType; limit?: number } = {}) {
    const matches = this.events.filter(e => (!filter.experimentId || e.experimentId === filter.experimentId)
      && (!filter.type || e.type === filter.type));
    return filter.limit === undefined ? matches : matches.slice(0, filter.limit);
  }
}
