import { BadRequestException, ConflictException, Injectable, NotFoundException, type OnModuleDestroy } from '@nestjs/common';
import { fork, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { datasets, type Dataset, type RunProgress } from './replay.js';

type Run = RunProgress & { id: string; dataset: Dataset };

@Injectable()
export class DatasetRunsService implements OnModuleDestroy {
  private latest: Run | null = null;
  private child?: ChildProcess;
  viewOrigin?: string;
  private get directory() {
    return resolve(process.env.SHLOOP_STATE_DIR ?? resolve(import.meta.dirname, '../../../../state'), 'dataset-runs');
  }

  status() { return { datasets, run: this.latest }; }

  start(value: unknown, previous?: string) {
    const dataset = datasets.find(name => name === value);
    if (!dataset) throw new BadRequestException('Unknown dataset');
    if (this.child && this.latest && !['complete', 'failed'].includes(this.latest.phase)) {
      if (this.latest?.dataset === dataset) return this.status();
      throw new ConflictException('Another dataset is running');
    }
    if (previous) {
      if (!/^[0-9a-f-]{36}$/.test(previous)) throw new BadRequestException('Invalid saved run');
      const file = join(this.directory, previous, 'results.json');
      if (!existsSync(file) || JSON.parse(readFileSync(file, 'utf8')).dataset !== dataset) throw new NotFoundException();
    }
    this.child?.kill();
    this.viewOrigin = undefined;
    const id = previous ?? randomUUID();
    const dir = join(this.directory, id);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const child = fork(fileURLToPath(new URL('./worker.js', import.meta.url)), [], {
      execArgv: [], stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
      env: { ...process.env, SHLOOP_PACK: dataset, SHLOOP_STATE_DIR: dir, SHLOOP_MODEL_MODE: 'required',
        SHLOOP_CODEX_TIMEOUT_MS: process.env.SHLOOP_CODEX_TIMEOUT_MS || '240000' },
    });
    this.child = child;
    this.latest = { id, dataset, phase: 'checking', processed: 0, total: 0, detail: 'Opening dataset…' };
    child.on('message', (message: RunProgress | { origin: string }) => {
      if (this.child !== child) return;
      if ('origin' in message) this.viewOrigin = message.origin;
      else this.latest = { ...message, id, dataset };
    });
    const finish = () => {
      if (this.child !== child) return;
      if (this.latest && !['complete', 'failed'].includes(this.latest.phase)) {
        this.latest = { ...this.latest, phase: 'failed', detail: 'The worker stopped before finishing this dataset.' };
      }
      this.viewOrigin = undefined;
      this.child = undefined;
    };
    child.once('error', finish);
    child.once('close', finish);
    return this.status();
  }

  results(id: string) {
    if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)) throw new NotFoundException();
    const path = join(this.directory, id, 'results.json');
    if (!existsSync(path)) throw new NotFoundException();
    return createReadStream(path);
  }

  onModuleDestroy() { this.child?.kill(); }
}
