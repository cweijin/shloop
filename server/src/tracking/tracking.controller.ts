import { BadRequestException, Body, Controller, Get, HttpCode, Inject, Post, Query } from '@nestjs/common';
import { ShopEventStore, type ShopEventInput, type ShopEventType } from '../contracts/index.js';
import { TrackingService } from './tracking.service.js';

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
    const limit = rawLimit === undefined ? undefined : Number(rawLimit);
    if (limit !== undefined && (!Number.isSafeInteger(limit) || limit < 0)) {
      throw new BadRequestException('limit must be a nonnegative integer');
    }
    return this.events.list({ experimentId, type, limit });
  }
}
