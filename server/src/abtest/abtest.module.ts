import { Module } from '@nestjs/common';
import { AbtestController } from './abtest.controller.js';
import { AbtestService } from './abtest.service.js';
import { EvaluationService } from './evaluation.service.js';

@Module({ controllers: [AbtestController], providers: [AbtestService, EvaluationService] })
export class AbtestModule {}
