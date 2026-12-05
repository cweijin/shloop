import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { readdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { stripVTControlCharacters } from 'node:util';

export type Mode = 'off' | 'required';
export class CheckFailed extends Error { }
export function check(value: unknown, message: string): asserts value {
  if (!value) throw new CheckFailed(message);
}

export async function freePort(): Promise<number> {
  const reservation = createServer();
  reservation.listen(0, '127.0.0.1');
  await once(reservation, 'listening');
  const address = reservation.address();
  await new Promise<void>((resolve, reject) => reservation.close(error => error ? reject(error) : resolve()));
  if (!address || typeof address === 'string') throw new CheckFailed('Could not reserve a local port');
  return address.port;
}

export class TestServer {
  private child?: ChildProcess;
  private closed?: Promise<unknown>;
  readonly api: string;
  errorLines = 0;

  constructor(private root: string, private state: string, private port: number,
    private pack: string, private mode: Mode) {
    this.api = 'http://127.0.0.1:' + port + '/api';
  }
  async start() {
    // main.js loads the ordinary git-ignored .env file. No secret is passed on a command line.
    const child = spawn(process.execPath, ['server/dist/main.js'], {
      cwd: this.root, stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env, NO_COLOR: '1', PORT: String(this.port), SHLOOP_PACK: this.pack, SHLOOP_MODEL_MODE: this.mode,
        SHLOOP_STATE_DIR: this.state, SHLOOP_THRESHOLD: '5', SHLOOP_BUYERS_PER_ARM: '100'
      }
    });
    this.child = child;
    this.closed = once(child, 'close');
    void this.closed.catch(() => { });
    for (const stream of [child.stdout, child.stderr]) {
      // Never echo or write the raw child logs. Count complete log lines across chunk boundaries.
      let partial = '';
      const line = (value: string) => { if (/\bERROR\b/.test(stripVTControlCharacters(value))) this.errorLines++; };
      stream.setEncoding('utf8').on('data', (chunk: string) => {
        const lines = (partial + chunk).split('\n');
        partial = lines.pop()!;
        lines.forEach(line);
      }).on('end', () => { if (partial) line(partial); });
    }
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline) {
      check(child.exitCode === null && child.signalCode === null, 'Server exited during startup. Check the built server, model key and Codex CLI');
      try { if ((await fetch(this.api + '/store', { signal: AbortSignal.timeout(1000) })).ok) return; }
      catch { /* The listening socket is not ready yet. */ }
      await delay(100);
    }
    throw new CheckFailed('Server startup deadline exceeded');
  }
  async stop() {
    const child = this.child;
    if (!child || !this.closed) return;
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
    const timer = setTimeout(() => child.kill('SIGKILL'), 3000);
    try { await this.closed; } finally { clearTimeout(timer); this.child = undefined; }
  }
  async response(path: string, body?: unknown): Promise<Response> {
    return fetch(this.api + path, {
      method: body === undefined ? 'GET' : 'POST', headers: { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(300_000)
    });
  }
  async json<T>(path: string, body?: unknown): Promise<T> {
    const result = await this.response(path, body);
    check(result.ok, path.split('?')[0] + ' returned HTTP ' + result.status);
    return await result.json() as T;
  }
}

export async function finishReport(directory: string, keep: boolean, data: object) {
  if (!keep) {
    // The directory was created exclusively for this run; only its report is kept by default.
    for (const item of await readdir(directory)) await rm(join(directory, item), { recursive: true, force: true });
  }
  const path = join(directory, 'smoke-report.json');
  await writeFile(path, JSON.stringify(data, null, 2) + '\n', { mode: 0o600 });
  console.log('Report: ' + path);
}
