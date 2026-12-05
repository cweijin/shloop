import { Controller, Get, Inject } from '@nestjs/common';
import { EventLogService } from './event-log.service.js';

@Controller('events')
export class EventsController {
  constructor(@Inject(EventLogService) private readonly log: EventLogService) {}
  @Get() list() { return this.log.list(); }
}
