import { Global, Module } from '@nestjs/common';
import { LlmService } from './llm.service.js';
import { EventBusService } from './event-bus.service.js';
import { EventLogService } from './event-log.service.js';
import { EventsController } from './events.controller.js';
import { LlmController } from './llm.controller.js';
import { ModelsController } from './models.controller.js';
import { PackService } from './pack.service.js';

const services = [LlmService, EventBusService, EventLogService, PackService];
@Global()
@Module({ providers: services, exports: services, controllers: [EventsController, LlmController, ModelsController] })
export class CommonModule {}
