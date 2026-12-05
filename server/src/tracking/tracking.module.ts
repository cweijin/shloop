import { Global, Module } from '@nestjs/common';
import { ShopEventStore } from '../contracts/index.js';
import { TrackingController } from './tracking.controller.js';
import { TrackingService } from './tracking.service.js';

@Global()
@Module({
  controllers: [TrackingController],
  providers: [TrackingService, { provide: ShopEventStore, useExisting: TrackingService }],
  exports: [ShopEventStore],
})
export class TrackingModule {}
