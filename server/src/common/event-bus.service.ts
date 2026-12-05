import { Inject, Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type { EventName, EventPayloads } from '../contracts/events.js';

@Injectable()
export class EventBusService {
  constructor(@Inject(EventEmitter2) private readonly emitter: EventEmitter2) {}

  emit<N extends EventName>(name: N, payload: EventPayloads[N]): void {
    this.emitter.emit(name, payload, name);
  }
}
