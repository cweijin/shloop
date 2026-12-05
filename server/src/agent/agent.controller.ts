import { BadRequestException, Body, Controller, Get, Inject, Post, Query } from '@nestjs/common';
import type { Message } from '../contracts/index.js';
import { AgentService } from './agent.service.js';

@Controller('agent')
export class AgentController {
  constructor(@Inject(AgentService) private readonly agent: AgentService) {}
  @Post('messages') ingest(@Body() messages: Message[]) {
    if (!Array.isArray(messages)) throw new BadRequestException('Expected a message array');
    return this.agent.ingest(messages);
  }
  @Get('issues') issues() { return this.agent.issues(); }
  @Get('topics') topics() { return this.agent.topics(); }
  @Get('proposals') proposals() { return this.agent.proposals(); }
  @Get('history') history(@Query('productId') productId?: string, @Query('topic') topic?: string) {
    return this.agent.history(productId, topic);
  }
  @Get('tags') tags() { return this.agent.tags(); }
}
