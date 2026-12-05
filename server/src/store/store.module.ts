import { Global, Module } from '@nestjs/common';
import { StoreApi } from '../contracts/index.js';
import { StoreController } from './store.controller.js';
import { StoreListener } from './store.listener.js';
import { StoreService } from './store.service.js';

@Global()
@Module({
  controllers: [StoreController],
  providers: [StoreService, StoreListener, { provide: StoreApi, useExisting: StoreService }],
  exports: [StoreApi],
})
export class StoreModule {}
