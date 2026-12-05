import { Body, Controller, ForbiddenException, Get, Header, Headers, HttpCode, Inject, Param, Post, StreamableFile } from '@nestjs/common';
import { DatasetRunsService } from './dataset-runs.service.js';

@Controller('dataset-runs')
export class DatasetRunsController {
  constructor(@Inject(DatasetRunsService) private readonly runs: DatasetRunsService) {}

  @Get() @Header('Cache-Control', 'no-store')
  status() { return this.runs.status(); }

  @Post() @HttpCode(202)
  start(@Body('dataset') dataset: unknown, @Headers('x-shloop-dataset-run') action?: string,
    @Headers('sec-fetch-site') site?: string, @Headers('origin') origin?: string, @Body('continueRun') previous?: string) {
    if (action !== 'start' || ((origin || site) && site !== 'same-origin')) {
      throw new ForbiddenException();
    }
    return this.runs.start(dataset, previous);
  }

  @Get(':id/results')
  results(@Param('id') id: string) {
    return new StreamableFile(this.runs.results(id), { type: 'application/json', disposition: 'attachment; filename="dataset-results.json"' });
  }
}
