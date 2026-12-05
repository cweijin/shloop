import { Global, Module } from '@nestjs/common';
import { AnalyticsApi, FakeAnalyticsApi } from '../contracts/index.js';
import { AnalyticsController } from './analytics.controller.js';
import { AnalyticsService } from './analytics.service.js';

@Global()
@Module({
  controllers: [AnalyticsController],
  providers: [AnalyticsService, { provide: AnalyticsApi, useClass: FakeAnalyticsApi }],
  exports: [AnalyticsApi],
})
export class AnalyticsModule {}
