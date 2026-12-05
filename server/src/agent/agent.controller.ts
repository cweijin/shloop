import { BadRequestException, Body, Controller, Get, Inject, Param, Post } from '@nestjs/common';
import type { Message } from '../contracts/index.js';
import { AgentService } from './agent.service.js';

@Controller('agent')
export class AgentController {
  constructor(@Inject(AgentService) private readonly agent: AgentService) {}
  @Post('messages') ingest(@Body() messages: Message[]) {
    if (!Array.isArray(messages)) throw new BadRequestException('Expected a message array');
    return this.agent.ingest(messages);
  }
  @Get('topics') topics() { return this.agent.topics(); }
  @Get('proposals') proposals() { return this.agent.proposals(); }
  @Post('proposals/:id/approve') approve(@Param('id') id: string) { return this.agent.approve(id); }
}
