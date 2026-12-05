import { Controller, Get, Inject } from '@nestjs/common';
import { LlmService } from './llm.service.js';

@Controller('llm')
export class LlmController {
  constructor(@Inject(LlmService) private readonly llm: LlmService) {}

  @Get('diagnostics')
  diagnostics() { return this.llm.diagnostics(); }
}
