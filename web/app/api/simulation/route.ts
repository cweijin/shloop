// The local dashboard launches the same finite shopper CLI as npm run simulate.
import { execFile } from 'node:child_process';
import { randomInt } from 'node:crypto';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import type { SimulationStatus } from '@/lib/simulation';

const runFile = promisify(execFile);
const host = globalThis as typeof globalThis & { shloopSimulation?: SimulationStatus };
const status = (): SimulationStatus => host.shloopSimulation ?? { phase: 'idle' };

export function GET() {
  return Response.json(status(), { headers: { 'Cache-Control': 'no-store' } });
}

async function sendShoppers(startedAt: string) {
  // Small cohorts give the agent time to consume questions before the next assignments.
  const cohorts = [8, 16, 40, 80, 80, 80, 80, 80];
  const seed = randomInt(2 ** 40);
  let visits = 0;
  let asks = 0;
  try {
    for (const [i, buyers] of cohorts.entries()) {
      if (i) await delay(1500);
      const { stdout } = await runFile(process.execPath, [
        '--import', 'tsx', 'scripts/simulate.ts', '--api', process.env.SHLOOP_SIMULATION_API!,
        '--product', 'thermal_top', '--mix', 'unsure_buyer=1',
        '--buyers', String(buyers), '--twins', '--seed', String(seed + i),
      ], { cwd: resolve(process.cwd(), '../server'), timeout: 120_000, killSignal: 'SIGKILL' });
      const result: { visits: number; asks: number } = JSON.parse(stdout);
      visits += result.visits;
      asks += result.asks;
      host.shloopSimulation = {
        startedAt,
        phase: i === cohorts.length - 1 ? 'complete' : 'running',
        detail: visits + ' shopper visits · ' + asks + ' questions recorded',
      };
    }
  } catch (error) {
    const timedOut = error instanceof Error && 'signal' in error && error.signal === 'SIGKILL';
    host.shloopSimulation = {
      phase: 'failed',
      detail: timedOut ? 'A shopper cohort exceeded its two-minute deadline. You can start a new run.'
        : 'Shopper traffic stopped. Check that the API is running with the winter catalog and the simulator is installed.',
    };
  }
}

export function POST(request: Request) {
  // Browser launches come from this dashboard. A cross-site form cannot start a run.
  if (request.headers.get('X-Shloop-Simulation') !== 'start') return new Response(null, { status: 403 });
  if (status().phase !== 'running') {
    const startedAt = new Date().toISOString();
    host.shloopSimulation = { phase: 'running', startedAt, detail: 'Sending shoppers to the Thermal Crew Top.' };
    void sendShoppers(startedAt);
  }
  return Response.json(status(), { status: 202, headers: { 'Cache-Control': 'no-store' } });
}
