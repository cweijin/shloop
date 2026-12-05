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
  @Get('engines') engines() { return this.agent.engines(); }
  @Get('issues') issues() { return this.agent.issues(); }
  @Get('topics') topics() { return this.agent.topics(); }
  @Get('questions') questions(@Query() query: Record<string, unknown>) {
    if (Object.keys(query).some(key => !['source', 'limit', 'after'].includes(key))) {
      throw new BadRequestException('Unknown questions query parameter');
    }
    const { source = 'all', limit = '200', after } = query;
    if (source !== 'all' && source !== 'buyers' && source !== 'tests') {
      throw new BadRequestException('source must be all, buyers or tests');
    }
    if (typeof limit !== 'string' || !/^\d+$/.test(limit) || Number(limit) < 1 || Number(limit) > 1000) {
      throw new BadRequestException('limit must be an integer from 1 to 1000');
    }
    if (after !== undefined && (typeof after !== 'string' || !after.trim())) {
      throw new BadRequestException('after must be a message ID');
    }
    const page = this.agent.questions(source, Number(limit), after);
    if (page === undefined) throw new BadRequestException('Unknown after message ID');
    return page;
  }
  @Get('proposals') proposals() { return this.agent.proposals(); }
  @Get('history') history(@Query('productId') productId?: string, @Query('topic') topic?: string) {
    return this.agent.history(productId, topic);
  }
  @Get('tags') tags() { return this.agent.tags(); }
}
