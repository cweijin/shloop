import { Controller, Get, Header, Inject } from '@nestjs/common';
import { LlmService } from './llm.service.js';

@Controller('system/models')
export class ModelsController {
  constructor(@Inject(LlmService) private readonly models: LlmService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  preflight() { return this.models.preflight(); }

  @Get('counters')
  @Header('Cache-Control', 'no-store')
  counters() { return this.models.counters(); }
}
