import { Module } from '@nestjs/common';
import { AbtestController } from './abtest.controller.js';
import { AbtestService } from './abtest.service.js';

@Module({ controllers: [AbtestController], providers: [AbtestService] })
export class AbtestModule {}
