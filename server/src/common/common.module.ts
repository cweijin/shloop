import { Global, Module, type MiddlewareConsumer } from '@nestjs/common';
import { LlmService } from './llm.service.js';
import { EventBusService } from './event-bus.service.js';
import { EventLogService } from './event-log.service.js';
import { EventsController } from './events.controller.js';
import { LlmController } from './llm.controller.js';
import { ModelsController } from './models.controller.js';
import { DatasetViewMiddleware } from './dataset-runs/dataset-view.middleware.js';
import { DatasetRunsController } from './dataset-runs/dataset-runs.controller.js';
import { DatasetRunsService } from './dataset-runs/dataset-runs.service.js';
import { PackService } from './pack.service.js';

const services = [LlmService, EventBusService, EventLogService, PackService];
@Global()
@Module({ providers: [...services, DatasetRunsService], exports: services, controllers: [EventsController, LlmController, ModelsController, DatasetRunsController] })
export class CommonModule {
  configure(consumer: MiddlewareConsumer) { consumer.apply(DatasetViewMiddleware).forRoutes('{*path}'); }
}
