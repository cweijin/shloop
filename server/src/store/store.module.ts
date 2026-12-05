import { Global, Module } from '@nestjs/common';
import { FakeStoreApi, StoreApi } from '../contracts/index.js';
import { StoreController } from './store.controller.js';
import { StoreListener } from './store.listener.js';
import { StoreService } from './store.service.js';

@Global()
@Module({
  controllers: [StoreController],
  providers: [StoreService, StoreListener, { provide: StoreApi, useClass: FakeStoreApi }],
  exports: [StoreApi],
})
export class StoreModule {}
