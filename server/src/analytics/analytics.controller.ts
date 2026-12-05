import { Controller, Get, Inject } from '@nestjs/common';
import { AnalyticsApi } from '../contracts/index.js';

@Controller('analytics')
export class AnalyticsController {
  constructor(@Inject(AnalyticsApi) private readonly analytics: AnalyticsApi) {}
  @Get('overview') overview() { return this.analytics.overview(); }
}
