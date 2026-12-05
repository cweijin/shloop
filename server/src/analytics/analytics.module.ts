import { Global, Module } from '@nestjs/common';
import { AnalyticsApi } from '../contracts/index.js';
import { AnalyticsController } from './analytics.controller.js';
import { AnalyticsService } from './analytics.service.js';

@Global()
@Module({
  controllers: [AnalyticsController],
  providers: [AnalyticsService, { provide: AnalyticsApi, useExisting: AnalyticsService }],
  exports: [AnalyticsApi],
})
export class AnalyticsModule {}
