import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import type { EventName, LoggedEvent } from '../contracts/events.js';

@Injectable()
export class EventLogService {
  private readonly log: LoggedEvent[] = [];

  @OnEvent('**', { prependListener: true })
  record(payload: unknown, name: EventName) {
    try {
      this.log.push({ seq: this.log.length + 1, at: new Date().toISOString(),
        name, payload: structuredClone(payload) });
    } catch (error) { Logger.error(error, EventLogService.name); }
  }

  list(): LoggedEvent[] { return this.log.slice(); }
}
