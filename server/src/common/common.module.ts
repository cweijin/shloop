import { Global, Module } from '@nestjs/common';
import { LlmService } from './llm.service.js';
import { EventBusService } from './event-bus.service.js';
import { EventLogService } from './event-log.service.js';
import { EventsController } from './events.controller.js';
import { PackService } from './pack.service.js';
import { ModelsController } from './models.controller.js';

const services = [LlmService, EventBusService, EventLogService, PackService];
@Global()
@Module({ providers: services, exports: services, controllers: [EventsController, ModelsController] })
export class CommonModule {}
