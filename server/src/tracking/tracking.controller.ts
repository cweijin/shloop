import { BadRequestException, Body, Controller, Get, GoneException, HttpCode, Inject, Post, Query } from '@nestjs/common';
import { ShopEventStore, type ShopEventInput, type ShopEventType } from '../contracts/index.js';
import { TrackingService } from './tracking.service.js';

const maxPageSize = 100;

function parseLimit(rawLimit?: string) {
  if (rawLimit === undefined) return undefined;
  const limit = Number(rawLimit);
  if (!Number.isSafeInteger(limit) || limit < 0) throw new BadRequestException('limit must be a nonnegative integer');
  return limit;
}

@Controller('tracking/events')
export class TrackingController {
  constructor(@Inject(ShopEventStore) private readonly events: ShopEventStore,
    @Inject(TrackingService) private readonly tracking: TrackingService) {}

  @Post() @HttpCode(200) append(@Body() inputs: ShopEventInput[], @Query('oncePerSession') oncePerSession?: string) {
    if (!Array.isArray(inputs)) throw new BadRequestException('Expected an event array');
    return oncePerSession === 'true' ? this.tracking.append(inputs, true) : this.events.append(inputs);
  }

  @Get() list(@Query('experimentId') experimentId?: string, @Query('type') type?: ShopEventType,
    @Query('limit') rawLimit?: string) {
    return this.events.list({ experimentId, type, limit: parseLimit(rawLimit) });
  }

  @Get('changes') changes(@Query('after') after?: string, @Query('limit') rawLimit?: string) {
    const limit = Math.min(parseLimit(rawLimit) ?? maxPageSize, maxPageSize);
    const page = this.tracking.changes(after, limit);
    if (page === null) throw new GoneException('The event cursor is no longer in the tracking log');
    return page;
  }
}
