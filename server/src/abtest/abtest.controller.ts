import { BadRequestException, Body, Controller, Get, Inject, Param, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { Arm } from '../contracts/index.js';
import { AbtestService } from './abtest.service.js';

@Controller('experiments')
export class AbtestController {
  constructor(@Inject(AbtestService) private readonly abtest: AbtestService) {}

  @Post('assign') assign(@Body() body: { sessionId: string }, @Res() response: Response) {
    if (!body?.sessionId) throw new BadRequestException('Expected a sessionId');
    response.json(this.abtest.assign(body.sessionId));
  }
  @Get() list() { return this.abtest.list(); }
  @Get(':id') get(@Param('id') id: string) { return this.abtest.get(id); }
  @Get(':id/store') store(@Param('id') id: string, @Query('arm') arm: Arm) {
    if (arm !== 'A' && arm !== 'B') throw new BadRequestException('arm must be A or B');
    return this.abtest.storeFor(id, arm);
  }
  @Get(':id/events') events(@Param('id') id: string) { return this.abtest.eventsFor(id); }
}
