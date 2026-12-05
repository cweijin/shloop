import { Inject, Injectable, type NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { DatasetRunsService } from './dataset-runs.service.js';

@Injectable()
export class DatasetViewMiddleware implements NestMiddleware {
  constructor(@Inject(DatasetRunsService) private readonly runs: DatasetRunsService) {}

  async use(req: Request, res: Response, next: NextFunction) {
    if (req.header('x-shloop-view') !== 'dataset' || !this.runs.status().run) return next();
    const path = req.originalUrl.replace(/^\/api(?=\/)/, '');
    const read = req.method === 'GET' && /^\/(agent|store|experiments|tracking|system)(\/|\?|$)/.test(path);
    const rollback = req.method === 'POST' && /^\/store\/versions\/[\w-]+\/rollback$/.test(path);
    if (!read && !rollback) return next();
    const origin = this.runs.viewOrigin;
    if (!origin) { res.sendStatus(503); return; }
    try {
      const response = await fetch(origin + '/api' + path, { method: req.method, redirect: 'error' });
      res.status(response.status).set('cache-control', 'no-store').type('application/json').send(await response.text());
    } catch { res.sendStatus(503); }
  }
}
