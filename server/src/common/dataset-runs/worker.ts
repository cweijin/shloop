import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { existsSync } from 'node:fs';
import { copyFile, readFile, rename, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { AppModule } from '../../app.module.js';
import type { Message, StoreVersion } from '../../contracts/index.js';
import { codexAvailable } from '../engine-config.js';
import { datasets, replayDataset, RunError, type Dataset, type DatasetRequest, type RunProgress } from './replay.js';
import { shopperCohort, simulateTrials } from './simulate.js';
import { hasPermanentStageFailure, runOutcome, type RunEngines, type RunIssue } from './outcome.js';

let latest: RunProgress = { phase: 'checking', processed: 0, total: 0, detail: 'Opening dataset…' };
function publish(update: Partial<RunProgress>) {
  latest = { ...latest, ...update };
  process.send?.(latest);
}
async function run() {
  const dataset = process.env.SHLOOP_PACK as Dataset;
  const dir = process.env.SHLOOP_STATE_DIR!;
  if (!datasets.includes(dataset) || !dir || !process.send) throw new Error('Invalid worker configuration');
  if (!process.env.OPENAI_API_KEY?.trim()) throw new RunError('Set OPENAI_API_KEY on the connected server and restart it.');
  if (process.platform === 'darwin' && !codexAvailable()) {
    process.env.PATH += ':/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS';
  }
  if (!codexAvailable()) throw new RunError('Install the Codex CLI or add it to the server’s PATH.');
  const data = resolve(import.meta.dirname, '../../../../data');
  const messages: Message[] = JSON.parse(await readFile(join(data, 'packs', dataset, 'messages.json'), 'utf8'));
  const events = join(dir, 'shop-events.jsonl');
  if (dataset !== 'winter' && !existsSync(events)) await copyFile(join(data, 'replay', dataset, 'events.jsonl'), events);
  const app = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
  app.setGlobalPrefix('api');
  await app.listen(0, '127.0.0.1');
  const origin = await app.getUrl();
  process.send({ origin });
  const request: DatasetRequest = async <T>(path: string, body?: unknown) => {
    const response = await fetch(origin + '/api' + path, { method: body === undefined ? 'GET' : 'POST',
      headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(1_800_000) });
    if (!response.ok) throw new RunError('The dataset API returned HTTP ' + response.status + ' at ' + path + '.');
    return response.json() as Promise<T>;
  };
  const output = join(dir, 'results.json');
  type TagReport = Awaited<ReturnType<typeof replayDataset>>;
  const saved: (TagReport & { finalEngines?: RunEngines; permanentStageFailure?: boolean }) | undefined =
    existsSync(output) ? JSON.parse(await readFile(output, 'utf8')) : undefined;
  let intakeDone = false;
  async function tag() {
    try {
      if (saved) {
        publish({ phase: 'running', processed: saved.tags.length, total: messages.length, detail: 'Continuing from saved buyer tags.' });
        return saved;
      }
      if (dataset === 'winter' && !existsSync(events)) {
        publish({ detail: 'Collecting the starter store’s baseline traffic…' });
        await shopperCohort(origin, 'thermal_top', 200, 0, 'unsure_buyer=1', false);
      }
      return await replayDataset(messages, request, publish);
    } finally { intakeDone = true; }
  }
  const [tagging, shopping] = await Promise.allSettled([tag(), simulateTrials(request, () => intakeDone,
    (trial, product, buyers, seed) => shopperCohort(origin, product, buyers, seed,
      trial.kind === 'clarity' ? 'unsure_buyer=1' : 'budget_buyer=70,bundle_customiser=15,unsure_buyer=15', true, trial.id),
    shoppers => publish({ shoppers }))]);
  if (tagging.status === 'rejected') throw tagging.reason;
  if (shopping.status === 'rejected') throw shopping.reason;
  const trials = shopping.value;
  const versions = await request<StoreVersion[]>('/store/versions');
  const engines = await request<RunEngines>('/agent/engines');
  const issues = await request<RunIssue[]>('/agent/issues');
  const permanentStageFailure = saved?.permanentStageFailure === true || hasPermanentStageFailure(tagging.value.engines) ||
    hasPermanentStageFailure(engines) || (saved?.finalEngines !== undefined && hasPermanentStageFailure(saved.finalEngines));
  const { complete, detail } = runOutcome(!tagging.value.missing.length && tagging.value.tags.length === messages.length,
    permanentStageFailure, engines, issues, trials.filter(t => t.status === 'model_failed').length);
  const report = { ...tagging.value, dataset, complete, trials, versions, shoppers: latest.shoppers, permanentStageFailure,
    finalEngines: engines, proposals: await request('/agent/proposals'), issues };
  await writeFile(output + '.tmp', JSON.stringify(report, null, 2), { mode: 0o600 });
  await rename(output + '.tmp', output);
  publish({ phase: complete ? 'complete' : 'failed', hasResults: true,
    detail: detail + ' ' + (trials.length ? versions.length + ' catalog ' +
      (versions.length === 1 ? 'change' : 'changes') + ' published.' : 'No proposal entered A/B testing.') });
}

// Keep the selected store available for inspection until the next run or server shutdown.
process.on('disconnect', () => process.exit());
try { await run(); }
catch (error) { publish({ phase: 'failed', detail: error instanceof RunError ? error.message : 'The dataset simulation stopped unexpectedly.' }); }
