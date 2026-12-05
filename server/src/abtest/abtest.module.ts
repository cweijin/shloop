import { Module } from '@nestjs/common';
import { EXPERIMENT_BOOT, newExperimentBoot } from './experiment-boot.js';
import { AbtestController } from './abtest.controller.js';
import { AbtestService } from './abtest.service.js';
import { EvaluationService } from './evaluation.service.js';
import { PageAnswersService } from './page-answers.service.js';
import { PageAnswersController } from './page-answers.controller.js';

@Module({
  controllers: [AbtestController, PageAnswersController],
  providers: [AbtestService, EvaluationService, PageAnswersService,
    { provide: EXPERIMENT_BOOT, useFactory: newExperimentBoot }],
})
export class AbtestModule {}
