import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Experiment } from '../src/contracts/index.js';
import { readOptions } from './simulation/options.js';
import { sendTraffic } from './simulation/runner.js';
import { ShopClient } from './simulation/shop-client.js';
import { scenarioNames, type ScenarioName } from './simulation/scenarios.js';
import { startScenario } from './simulation/scenario-server.js';

async function main() {
  const [name, ...args] = process.argv.slice(2);
  if (!scenarioNames.includes(name as ScenarioName)) throw new Error('Expected one of ' + scenarioNames.join(', '));
  const options = readOptions(args);
  if (options.forever || args.some(arg => arg === '--api' || arg.startsWith('--api='))) {
    throw new Error('Scenario commands run a finite experiment on an isolated server. Use simulate for live traffic.');
  }
  const dir = await mkdtemp(join(tmpdir(), 'shloop-scenario-'));
  process.env.SHLOOP_STATE_DIR = dir;
  process.env.SHLOOP_PACK = 'winter_demo';
  try {
    const { app, url, scenario } = await startScenario(name as ScenarioName);
    try {
      const client = new ShopClient(url);
      const [experiment] = await client.request<Experiment[]>('/experiments');
      if (!experiment) throw new Error('Scenario experiment failed to start');
      const read = () => client.request<Experiment>('/experiments/' + experiment.id);
      const explicitCount = args.some(arg => arg === '--buyers' || arg.startsWith('--buyers='));
      const buyers = explicitCount ? options.buyers : experiment.target * (options.twins ? 2 : 5);
      const totals = await sendTraffic(client, { ...options, buyers, product: options.product ?? scenario.landing, mix: options.mix ?? scenario.mix },
        async () => (await read()).status !== 'running');
      const result = await read();
      console.log(JSON.stringify({ scenario: name, seed: options.seed, twins: options.twins, ...totals,
        tested: scenario.patch, status: result.status, looks: result.evaluations?.map(e => ({
          look: e.look, outcome: e.decision.outcome, metric: e.comparison.metric, primary: e.comparison.primary, reasons: e.decision.reasons,
        })) }, null, 2));
    } finally { await app.close(); }
  } finally { await rm(dir, { recursive: true, force: true }); }
}
main().catch(error => { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; });
