import { BadRequestException, Body, Controller, HttpCode, Inject, Post } from '@nestjs/common';
import { isNeedId } from './logic/simulation/needs.js';
import { PageAnswersService } from './page-answers.service.js';
import { AbtestService } from './abtest.service.js';

@Controller('experiments/page-answers')
export class PageAnswersController {
  constructor(@Inject(PageAnswersService) private readonly pages: PageAnswersService,
    @Inject(AbtestService) private readonly experiments: AbtestService) {}
  @Post() @HttpCode(200)
  async answer(@Body() page: { name?: unknown; description?: unknown; need?: unknown; experimentId?: unknown }) {
    if (typeof page?.name !== 'string' || typeof page.description !== 'string' || !isNeedId(page.need)) {
      throw new BadRequestException('Expected a product name, description and supported need');
    }
    if (page.experimentId != null && (typeof page.experimentId !== 'string' || !page.experimentId.trim())) {
      throw new BadRequestException('Expected a valid experiment ID');
    }
    const trial = page.experimentId ? this.experiments.judgingFor(page.experimentId) : undefined;
    return this.pages.answer(page.name, page.description, page.need, trial);
  }
}
