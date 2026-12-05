import { BadRequestException, Body, Controller, Get, Header, Inject, NotFoundException, Param, Post } from '@nestjs/common';
import { StoreApi, type Patch } from '../contracts/index.js';

@Controller('store')
export class StoreController {
  constructor(@Inject(StoreApi) private readonly store: StoreApi) {}
  @Get() snapshot() { return this.store.snapshot(); }

  @Get('products/:id') product(@Param('id') id: string) {
    const product = this.store.snapshot().products.find(p => p.id === id);
    if (!product) throw new NotFoundException('Unknown product');
    return product;
  }

  @Post('preview') preview(@Body() body: { patches: Patch[] }) {
    if (!Array.isArray(body?.patches)) throw new BadRequestException('Expected a patches array');
    try {
      return this.store.preview(body.patches);
    } catch (error) {
      throw new BadRequestException(error instanceof Error ? error.message : 'Invalid patches');
    }
  }

  @Get('versions') @Header('X-Shloop-Store-Durable', '1') versions() { return this.store.versions(); }

  @Get('versions/:id/snapshot') version(@Param('id') id: string) {
    if (!this.store.snapshotAt) throw new NotFoundException('Historical snapshots unavailable');
    return this.store.snapshotAt(id);
  }

  @Post('versions/:id/rollback') rollback(@Param('id') id: string) { return this.store.rollback(id); }
}
