import { access, chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runCodexJson } from './codex-harness.js';

const schema = { type: 'object', properties: { index: { type: 'integer' } }, required: ['index'], additionalProperties: false };
const key = 'test-credential';
let dir: string, marker: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'shloop-cli-test-'));
  marker = join(dir, 'observation');
  vi.stubEnv('PATH', [dir, dirname(process.execPath)].join(delimiter));
  vi.stubEnv('OPENAI_API_KEY', 'unrelated');
  vi.stubEnv('SHLOOP_PRIVATE', 'private-parent-field');
});
afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  await rm(dir, { recursive: true, force: true });
});

async function binary(body: string) {
  const path = join(dir, 'codex');
  await writeFile(path, '#!/usr/bin/env node\n' + body);
  await chmod(path, 0o700);
}

describe(runCodexJson.name, () => {
  it('provides only a per-run key, isolated directories, schema and a read-only structured request', async () => {
    await binary(`
      const fs = require('node:fs'), path = require('node:path');
      const args = process.argv.slice(2);
      const ok = args[0] === 'exec' && args.at(-1) === '-' && args.includes('--ephemeral') &&
        args.includes('--strict-config') && args.includes('--ignore-user-config') && args.includes('--skip-git-repo-check') &&
        args[args.indexOf('--model') + 1] === 'gpt-6.2-astra' && args.includes('model_reasoning_effort="xhigh"') &&
        args[args.indexOf('--sandbox') + 1] === 'read-only' && args.includes('shell_tool') &&
        args.includes('approval_policy="never"') && args.includes('web_search="disabled"') &&
        !args.join(' ').includes('synthetic question') && !args.join(' ').includes(process.env.CODEX_API_KEY) &&
        process.env.CODEX_API_KEY === 'test-credential' && !process.env.OPENAI_API_KEY && !process.env.SHLOOP_PRIVATE &&
        JSON.parse(fs.readFileSync(args[args.indexOf('--output-schema') + 1])).properties.index.type === 'integer' &&
        fs.readdirSync('.').length === 0 && process.env.HOME !== process.env.CODEX_HOME &&
        fs.realpathSync(path.dirname(process.env.CODEX_HOME)) === path.dirname(process.cwd());
      const input = JSON.parse(fs.readFileSync(0, 'utf8'));
      fs.writeFileSync(${JSON.stringify(marker)}, path.dirname(process.cwd()));
      if (!ok || input.input !== 'synthetic question' || input.instructions !== 'Choose an index') process.exit(5);
      process.stdout.write(JSON.stringify({index:1}));
    `);
    expect(await runCodexJson(key, 'Choose an index', 'synthetic question', schema)).toEqual({ index: 1 });
    await expect(access(await readFile(marker, 'utf8'))).rejects.toThrow();
  });

  it.each([
    ['process.stderr.write(process.env.CODEX_API_KEY); process.exit(2);', 'Codex request failed'],
    ['process.stdout.write("buyer text that must stay private");', 'Codex returned invalid JSON'],
    ['process.stdout.write("x".repeat(300000));', 'Codex response exceeded the size limit'],
  ])('returns a bounded diagnostic on CLI failure', async (body, expected) => {
    await binary(body);
    await expect(runCodexJson(key, 'decide', 'input', schema)).rejects.toThrow(expected);
  });

  it('terminates a stalled CLI process group and removes its directories', async () => {
    await binary(`
      const fs = require('node:fs');
      // A descendant holding stdout open keeps the request pending if only the launcher is killed.
      require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 60000)'], { stdio: ['ignore', 1, 2] });
      fs.writeFileSync(${JSON.stringify(marker)}, require('node:path').dirname(process.cwd()));
      setInterval(() => {}, 60000);
    `);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const done = expect(runCodexJson(key, 'decide', 'input', schema)).rejects.toThrow('Codex request timed out');
    let cwd: string | undefined;
    for (let i = 0; i < 200 && !cwd; i++) {
      try { cwd = await readFile(marker, 'utf8'); }
      catch { await sleep(10); }
    }
    expect(cwd).toBeTruthy();
    await vi.advanceTimersByTimeAsync(45_000);
    await done;
    await expect(access(cwd!)).rejects.toThrow();
  });

  it('reports missing configuration or CLI without child diagnostics', async () => {
    await expect(runCodexJson('', 'decide', 'input', schema)).rejects.toThrow('Codex API key is missing');
    vi.stubEnv('PATH', dir);
    await expect(runCodexJson(key, 'decide', 'input', schema)).rejects.toThrow('Codex CLI could not start');
  });
});
