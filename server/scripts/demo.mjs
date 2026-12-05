import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile } from 'node:fs/promises';
import { createServer, isIP } from 'node:net';
import { networkInterfaces, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { importReplayTraffic } from './demo-replay.mjs';
import { checkDemoPreflight, checkRequiredStages, demoModelSettings, settleDemoEngines } from './demo-engines.mjs';

const root = resolve(import.meta.dirname, '../..');
const packs = new Set(['winter', 'winter_demo', 'winter_expanded', 'winter_train', 'winter_test']);
const children = new Set();
const stopped = new AbortController();
let problem;

function stop(error) {
  if (stopped.signal.aborted) return;
  problem = error;
  stopped.abort();
  for (const child of children) signal(child, 'SIGTERM');
}
function signal(child, name) {
  if (child.exitCode !== null || child.signalCode || !child.pid) return;
  try {
    if (process.platform === 'win32') child.kill(name);
    else process.kill(-child.pid, name);
  } catch (error) { if (error.code !== 'ESRCH') throw error; }
}
function launch(command, args, cwd, env, label, persistent = false) {
  if (stopped.signal.aborted) throw new Error('Demo stopped');
  // Child tools never echo seller input, provider diagnostics, or environment values.
  const child = spawn(command, args, { cwd, env, stdio: 'ignore', detached: process.platform !== 'win32' });
  children.add(child);
  const closed = once(child, 'close').then(([code]) => {
    if (!stopped.signal.aborted && (persistent || code !== 0)) throw new Error(label + ' exited (' + code + ')');
  }).finally(() => children.delete(child));
  closed.catch(() => stop(new Error(label + ' failed')));
  return closed;
}

async function freePort(host) {
  const socket = createServer();
  socket.listen(0, host);
  await once(socket, 'listening');
  const { port } = socket.address();
  await new Promise((resolve, reject) => socket.close(err => err ? reject(err) : resolve()));
  return port;
}
const urlFor = (host, port) => 'http://' + (isIP(host) === 6 ? '[' + host + ']' : host) + ':' + port;
function advertisedHosts(host) {
  if (host !== '0.0.0.0' && host !== '::') return [host];
  const family = host === '::' ? 'IPv6' : 'IPv4';
  const addresses = Object.values(networkInterfaces()).flat().filter(item =>
    item && !item.internal && item.family === family && !item.scopeid).map(item => item.address);
  return [...new Set([host === '::' ? '::1' : '127.0.0.1', ...addresses])];
}
async function ready(url) {
  const deadline = Date.now() + 90_000;
  while (!stopped.signal.aborted && Date.now() < deadline) {
    try { if ((await fetch(url, { signal: AbortSignal.any([stopped.signal, AbortSignal.timeout(1500)]) })).ok) return; }
    catch { /* Startup is still in progress. */ }
    await delay(150, undefined, { signal: stopped.signal });
  }
  throw new Error('Service did not become ready');
}
function* chunks(messages, target = 160) {
  const ordered = [...messages].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const last = new Map(ordered.map((m, i) => [m.enquiryId, i]));
  let start = 0, end = -1;
  for (const [i, m] of ordered.entries()) {
    end = Math.max(end, last.get(m.enquiryId));
    if (i === end && i + 1 - start >= target) {
      yield ordered.slice(start, i + 1);
      start = i + 1;
    }
  }
  if (start < ordered.length) yield ordered.slice(start);
}

async function main() {
  const { values: { host } } = parseArgs({ options: { host: { type: 'string', default: '127.0.0.1' } } });
  if (!host?.trim() || /[\s/]/.test(host)) throw new Error('--host expects a local bind address');
  if (existsSync(join(root, '.env'))) process.loadEnvFile(join(root, '.env'));
  const pack = process.env.SHLOOP_PACK || 'winter_train';
  const settings = demoModelSettings(process.env), mode = settings.SHLOOP_MODEL_MODE;
  if (!packs.has(pack)) throw new Error('Invalid SHLOOP_PACK');
  const state = await mkdtemp(join(tmpdir(), 'shloop-demo-'));
  const hosts = advertisedHosts(host);
  const port = await freePort(host), api = urlFor(hosts[0], port);
  const apiEnv = { ...process.env, ...settings, PORT: String(port), SHLOOP_PACK: pack, SHLOOP_STATE_DIR: state };
  const webEnv = { ...process.env, SHLOOP_API: api, SHLOOP_MODEL_MODE: mode, NEXT_PUBLIC_FIXTURES: '0', NEXT_TELEMETRY_DISABLED: '1' };
  for (const key of ['OPENAI_API_KEY', 'CODEX_API_KEY', 'LLM_API_KEY']) delete webEnv[key];
  console.log('Building server and dashboard for ' + pack + ' (' + mode + ')');
  await launch('npm', ['run', 'build', '-w', 'server'], root, webEnv, 'Server build');
  await launch('npm', ['run', 'build', '-w', 'web'], root, webEnv, 'Dashboard build');
  launch(process.execPath, ['server/scripts/demo-api.mjs', host], root, apiEnv, 'API', true);
  await ready(api + '/api/store');
  async function request(path, body) {
    const response = await fetch(api + '/api' + path, { method: body === undefined ? 'GET' : 'POST',
      headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.any([stopped.signal, AbortSignal.timeout(mode === 'required' ? 1_800_000 : 300_000)]) });
    if (!response.ok) throw new Error(path + ' returned HTTP ' + response.status);
    return response.json();
  }
  const preflight = await request('/system/models');
  checkDemoPreflight(preflight, mode, apiEnv.SHLOOP_ASTRA_MODEL);
  const webPort = await freePort(host), dashboard = urlFor(hosts[0], webPort);
  const dashboardUrls = hosts.map(name => urlFor(name, webPort) + '/agentic-loop');
  launch(process.execPath, [join(root, 'node_modules/next/dist/bin/next'), 'start', '-H', host, '-p', String(webPort)],
    join(root, 'web'), webEnv, 'Dashboard', true);
  await ready(dashboard + '/agentic-loop');
  for (const url of dashboardUrls) console.log('Dashboard ' + url);
  console.log('API ' + api + '/api\nState ' + state);
  console.log('Model preflight ' + JSON.stringify(preflight));

  if (apiEnv.SHLOOP_MEASURE_GATE !== 'off') {
    const store = await request('/store');
    for (const [seed, product] of [[0, 'thermal_top'], [17, 'head_to_toe']]) {
      if (!store.products.some(p => p.id === product)) continue;
      await launch(process.execPath, ['--import', 'tsx', 'server/scripts/simulate.ts', '--api', api, '--product', product,
        '--mix', 'unsure_buyer=1', '--buyers', '200', '--batch', '100', '--seed', String(seed)], root, webEnv, 'Baseline shoppers');
      console.log('Independent baseline: 200 ' + product + ' visits, seed ' + seed);
    }
  }
  const messages = JSON.parse(await readFile(join(root, 'data/packs', pack, 'messages.json'), 'utf8'));
  let accepted = 0;
  for (const turns of chunks(messages)) {
    await request('/agent/messages', turns);
    accepted += turns.length;
    console.log('Buyer turns ' + accepted + '/' + messages.length);
    const counts = await request('/agent/engines');
    if (mode === 'required') checkRequiredStages(counts);
  }
  const replay = join(root, 'data/replay', pack, 'events.jsonl');
  if (pack !== 'winter' || existsSync(replay)) {
    const recorded = await importReplayTraffic(replay, request);
    console.log('Historical shop events ' + recorded + ' (buyer questions already ingested)');
  }
  const engines = await settleDemoEngines(request, mode, ms => delay(ms, undefined, { signal: stopped.signal }));
  if (mode === 'required') {
    if (engines.stages.tagging.openai_decisions !== messages.length) throw new Error('Missing hosted tagging evidence');
  }
  const [history, parked] = await Promise.all([request('/agent/history'), request('/agent/issues')]);
  const issues = [...new Set([...history.map(h => h.proposal.trigger), ...parked.map(p => p.trigger)].map(t => t.productId + '/' + t.topic))].sort();
  console.log('Engines ' + JSON.stringify(engines) + '\nIssues ' + JSON.stringify(issues));
  console.log('Ready: ' + dashboard + '/agentic-loop (Ctrl+C stops API and dashboard)');
  await once(stopped.signal, 'abort');
}
for (const name of ['SIGINT', 'SIGTERM']) process.on(name, () => stop());
try { await main(); }
catch (error) { if (!stopped.signal.aborted) stop(error); }
finally {
  stop();
  const deadline = Date.now() + 3000;
  while (children.size && Date.now() < deadline) await delay(50);
  for (const child of children) signal(child, 'SIGKILL');
}
if (problem) { console.error('Demo failed: ' + (problem instanceof Error ? problem.message.split('\n')[0] : 'runtime error')); process.exitCode = 1; }
