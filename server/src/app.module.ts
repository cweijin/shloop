import { Module } from '@nestjs/common';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { CommonModule } from './common/common.module.js';
import { StoreModule } from './store/store.module.js';
import { AgentModule } from './agent/agent.module.js';
import { AnalyticsModule } from './analytics/analytics.module.js';
import { TrackingModule } from './tracking/tracking.module.js';
import { AbtestModule } from './abtest/abtest.module.js';

@Module({ imports: [
  EventEmitterModule.forRoot({ wildcard: true, delimiter: '.' }), CommonModule,
  StoreModule, AgentModule, AnalyticsModule, TrackingModule, AbtestModule,
] })
export class AppModule {}
