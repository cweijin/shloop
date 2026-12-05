import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

export const root = fileURLToPath(new URL('../../../', import.meta.url));

async function availablePort() {
  const socket = createServer();
  socket.listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const { port } = socket.address();
  await new Promise(resolve => socket.close(resolve));
  return port;
}

// Explicit empty values also keep a developer's .env from enabling models in offline runs.
export function environment(pack, state, hosted) {
  const mode = hosted ? 'required' : 'off';
  const env = { ...process.env, SHLOOP_PACK: pack, SHLOOP_STATE_DIR: state, SHLOOP_MODEL_MODE: mode, SHLOOP_LLM_MODE: mode,
    SHLOOP_THRESHOLD: '5', SHLOOP_BUYERS_PER_ARM: '100', LLM_API_KEY: '' };
  if (!hosted) Object.assign(env, { OPENAI_API_KEY: '', CODEX_API_KEY: '' });
  return env;
}

export async function startServer(env) {
  const port = await availablePort();
  const origin = 'http://127.0.0.1:' + port;
  const child = spawn(process.execPath, ['server/dist/main.js'], {
    cwd: root, env: { ...env, PORT: String(port) }, stdio: 'ignore',
  });
  const exited = once(child, 'exit');
  async function stop() {
    if (child.exitCode !== null || child.signalCode) return;
    child.kill('SIGTERM');
    const timer = setTimeout(() => child.kill('SIGKILL'), 3000).unref();
    try { await exited; } finally { clearTimeout(timer); }
  }
  async function request(path, body, expected) {
    const response = await fetch(origin + '/api' + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
      signal: AbortSignal.timeout(600_000),
    });
    if (expected !== undefined ? response.status !== expected : !response.ok) {
      throw new Error(path.split('?')[0] + ' returned HTTP ' + response.status);
    }
    return response.json();
  }
  try {
    for (let i = 0; i < 200; i++) {
      if (child.exitCode !== null || child.signalCode) throw new Error('Built API exited during startup');
      try {
        const response = await fetch(origin + '/api/store', { signal: AbortSignal.timeout(500) });
        if (response.ok) return { origin, stop, request };
      } catch { /* the listening socket is still starting */ }
      await delay(50);
    }
    throw new Error('Built API did not become ready');
  } catch (err) {
    await stop();
    throw err;
  }
}

export async function traffic(server, env, { buyers, seed, twins = false, aimed = true, batch = 25 }) {
  const args = ['--import', 'tsx', 'server/scripts/simulate.ts', '--api', server.origin,
    '--buyers', String(buyers), '--seed', String(seed), '--batch', String(batch)];
  if (aimed) args.push('--product', 'thermal_top', '--mix', 'unsure_buyer=1');
  if (twins) args.push('--twins');
  const child = spawn(process.execPath, args, { cwd: root, env, stdio: ['ignore', 'pipe', 'ignore'] });
  const output = [];
  child.stdout.on('data', data => output.push(data));
  const timer = setTimeout(() => child.kill('SIGKILL'), 600_000).unref();
  try {
    const [code] = await once(child, 'close');
    if (code !== 0) throw new Error('Shopper CLI exited without completing its cohort');
    return JSON.parse(Buffer.concat(output).toString().trim());
  } finally { clearTimeout(timer); }
}
