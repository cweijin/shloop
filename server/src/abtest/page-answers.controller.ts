import { BadRequestException, Body, Controller, Get, HttpCode, Inject, Param, Post } from '@nestjs/common';
import { AbtestService } from './abtest.service.js';
import { isNeedId } from './logic/simulation/needs.js';
import { PageAnswersService } from './page-answers.service.js';

@Controller('experiments')
export class PageAnswersController {
  constructor(@Inject(PageAnswersService) private readonly pages: PageAnswersService,
    @Inject(AbtestService) private readonly experiments: AbtestService) {}

  @Get(':id/page-answers')
  totals(@Param('id') id: string) {
    this.experiments.get(id);
    return this.pages.totals(id);
  }

  @Post('page-answers') @HttpCode(200)
  answer(@Body() page: { name?: unknown; description?: unknown; need?: unknown; experimentId?: unknown }) {
    if (typeof page?.name !== 'string' || typeof page.description !== 'string' || !isNeedId(page.need)) {
      throw new BadRequestException('Expected a product name, description and supported need');
    }
    const id = page.experimentId;
    if (id != null) {
      if (typeof id !== 'string' || !id.trim()) throw new BadRequestException('Invalid experiment id');
      this.experiments.get(id);
    }
    return this.pages.judgment(page.name, page.description, page.need, id ?? null);
  }
}
