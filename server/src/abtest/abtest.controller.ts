import { BadRequestException, Body, Controller, Get, Inject, Param, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { Arm } from '../contracts/index.js';
import { AbtestService } from './abtest.service.js';
import { PageAnswersService } from './page-answers.service.js';
import type { Arrival } from './assignments.js';

function isArrival(value: unknown): value is Arrival {
  if (!value || typeof value !== 'object') return false;
  const { buyerId, pairId, productId } = value as Partial<Arrival>;
  return typeof buyerId === 'string' && !!buyerId.trim()
    && (pairId === undefined || (typeof pairId === 'string' && !!pairId.trim()))
    && (productId === undefined || (typeof productId === 'string' && !!productId.trim()));
}

@Controller('experiments')
export class AbtestController {
  constructor(@Inject(AbtestService) private readonly abtest: AbtestService,
    @Inject(PageAnswersService) private readonly pages: PageAnswersService) {}

  @Post('assign') assign(@Body() body: { sessionId?: string; productId?: string; buyers?: Arrival[] }, @Res() response: Response) {
    if (body?.buyers !== undefined) {
      if (!Array.isArray(body.buyers) || !body.buyers.every(isArrival)) throw new BadRequestException('Invalid buyers');
      const assigned = this.abtest.assignMany(body.buyers);
      return response.json({ assignments: body.buyers.map((buyer, index) => ({
        buyerId: buyer.buyerId, ...(assigned[index] ?? { experimentId: null, arm: null }),
      })) });
    }
    if (typeof body?.sessionId !== 'string' || !body.sessionId.trim()) throw new BadRequestException('Expected a sessionId');
    if (typeof body.productId !== 'string' || !body.productId.trim()) throw new BadRequestException('Expected a productId');
    response.json(this.abtest.assign({ buyerId: body.sessionId, productId: body.productId }));
  }
  @Get() list() { return this.abtest.list().map(trial => this.pages.experiment(trial)); }
  @Get(':id') get(@Param('id') id: string) { return this.pages.experiment(this.abtest.get(id)); }
  @Get(':id/store') store(@Param('id') id: string, @Query('arm') arm: Arm) {
    if (arm !== 'A' && arm !== 'B') throw new BadRequestException('arm must be A or B');
    return this.abtest.storeFor(id, arm);
  }
  @Get(':id/events') events(@Param('id') id: string) { return this.abtest.eventsFor(id); }
}
