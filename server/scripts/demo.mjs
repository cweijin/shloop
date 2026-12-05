import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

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

async function freePort() {
  const socket = createServer();
  socket.listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const { port } = socket.address();
  await new Promise((resolve, reject) => socket.close(err => err ? reject(err) : resolve()));
  return port;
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
  if (existsSync(join(root, '.env'))) process.loadEnvFile(join(root, '.env'));
  const pack = process.env.SHLOOP_PACK || 'winter_train';
  const mode = process.env.SHLOOP_MODEL_MODE || (process.env.OPENAI_API_KEY?.trim() ? 'required' : 'off');
  if (!packs.has(pack) || !['off', 'auto', 'required'].includes(mode)) throw new Error('Invalid SHLOOP_PACK or SHLOOP_MODEL_MODE');
  if (mode === 'required' && !process.env.OPENAI_API_KEY?.trim()) throw new Error('Required mode needs OPENAI_API_KEY');
  const state = await mkdtemp(join(tmpdir(), 'shloop-demo-'));
  const port = await freePort(), api = 'http://127.0.0.1:' + port;
  const apiEnv = { ...process.env, PORT: String(port), SHLOOP_PACK: pack, SHLOOP_STATE_DIR: state, SHLOOP_MODEL_MODE: mode };
  const webEnv = { ...process.env, SHLOOP_API: api, SHLOOP_MODEL_MODE: mode, NEXT_PUBLIC_FIXTURES: '0', NEXT_TELEMETRY_DISABLED: '1' };
  for (const key of ['OPENAI_API_KEY', 'CODEX_API_KEY', 'LLM_API_KEY']) delete webEnv[key];
  console.log('Building server and dashboard for ' + pack + ' (' + mode + ')');
  await launch('npm', ['run', 'build', '-w', 'server'], root, webEnv, 'Server build');
  await launch('npm', ['run', 'build', '-w', 'web'], root, webEnv, 'Dashboard build');
  launch(process.execPath, ['server/dist/main.js'], root, apiEnv, 'API', true);
  await ready(api + '/api/store');
  async function request(path, body) {
    const response = await fetch(api + '/api' + path, { method: body === undefined ? 'GET' : 'POST',
      headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.any([stopped.signal, AbortSignal.timeout(300_000)]) });
    if (!response.ok) throw new Error(path + ' returned HTTP ' + response.status);
    return response.json();
  }
  const preflight = await request('/system/models');
  if (preflight.mode !== mode || (mode === 'required' && (!preflight.decisions.ok || !preflight.astra.ok ||
    preflight.decisions.model !== 'gpt-6-luna' || preflight.astra.model !== 'gpt-6.2-astra'))) {
    throw new Error('Hosted preflight did not confirm both required model routes');
  }
  const webPort = await freePort(), dashboard = 'http://127.0.0.1:' + webPort;
  launch(process.execPath, [join(root, 'node_modules/next/dist/bin/next'), 'start', '-H', '127.0.0.1', '-p', String(webPort)],
    join(root, 'web'), webEnv, 'Dashboard', true);
  await ready(dashboard + '/agentic-loop');
  console.log('Dashboard ' + dashboard + '/agentic-loop\nAPI ' + api + '/api\nState ' + state);
  console.log('Model preflight ' + JSON.stringify(preflight));

  const store = await request('/store');
  for (const [seed, product] of [[0, 'thermal_top'], [17, 'head_to_toe']]) {
    if (!store.products.some(p => p.id === product)) continue;
    await launch(process.execPath, ['--import', 'tsx', 'server/scripts/simulate.ts', '--api', api, '--product', product,
      '--mix', 'unsure_buyer=1', '--buyers', '200', '--batch', '100', '--seed', String(seed)], root, webEnv, 'Baseline shoppers');
    console.log('Independent baseline: 200 ' + product + ' visits, seed ' + seed);
  }
  const messages = JSON.parse(await readFile(join(root, 'data/packs', pack, 'messages.json'), 'utf8'));
  let accepted = 0;
  for (const turns of chunks(messages)) {
    await request('/agent/messages', turns);
    accepted += turns.length;
    console.log('Buyer turns ' + accepted + '/' + messages.length);
    const counts = await request('/agent/engines');
    if (mode === 'required' && (counts.failures !== 0 || counts.fallbacks !== 0)) throw new Error('Strict agent stage failed');
  }
  // An empty intake waits for any outstanding planning and review work without adding a message.
  await request('/agent/messages', []);
  const engines = await request('/agent/engines');
  if (mode === 'required' && (engines.pending !== 0 || engines.failures || engines.fallbacks ||
    engines.stages.tagging.openai_decisions !== messages.length)) {
    throw new Error('Missing hosted stage evidence');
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
