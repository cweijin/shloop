import { BadRequestException, Body, Controller, HttpCode, Inject, Post } from '@nestjs/common';
import { isNeedId } from './logic/simulation/needs.js';
import { PageAnswersService } from './page-answers.service.js';

@Controller('experiments/page-answers')
export class PageAnswersController {
  constructor(@Inject(PageAnswersService) private readonly pages: PageAnswersService) {}
  @Post() @HttpCode(200)
  async answer(@Body() page: { name?: unknown; description?: unknown; need?: unknown }) {
    if (typeof page?.name !== 'string' || typeof page.description !== 'string' || !isNeedId(page.need)) {
      throw new BadRequestException('Expected a product name, description and supported need');
    }
    return { answered: await this.pages.answer(page.name, page.description, page.need) };
  }
}
