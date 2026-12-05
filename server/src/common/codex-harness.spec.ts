import { access, chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { codexVersion, runCodexJson } from './codex-harness.js';
import { astraEffort, astraTimeoutMs } from './engine-config.js';

const schema = { type: 'object', properties: { index: { type: 'integer' } }, required: ['index'], additionalProperties: false };
const key = 'test-credential';
let dir: string, marker: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'shloop-cli-test-'));
  marker = join(dir, 'observation');
  vi.stubEnv('PATH', [dir, dirname(process.execPath)].join(delimiter));
  vi.stubEnv('OPENAI_API_KEY', 'unrelated');
  vi.stubEnv('SHLOOP_PRIVATE', 'private-parent-field');
  vi.stubEnv('SHLOOP_ASTRA_MODEL', undefined);
  vi.stubEnv('SHLOOP_ASTRA_EFFORT', undefined);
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
  it.each(['minimal', 'low', 'medium', 'high', 'xhigh'])('accepts the %s effort setting', level => {
    vi.stubEnv('SHLOOP_ASTRA_EFFORT', level);
    expect(astraEffort()).toBe(level);
  });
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

  it.each([
    ['turn.failed', '429 Too Many Requests', 'rate_limit'],
    ['turn.failed', 'insufficient_quota', 'quota_exceeded'],
    ['turn.failed', 'Quota exceeded. Check your plan and billing details.', 'quota_exceeded'],
    ['stderr', '401 Unauthorized', 'authentication'],
    ['stderr', '503 Service Unavailable', 'unavailable'],
  ])('classifies %s %s without exposing raw diagnostics', async (source, diagnostic, errorClass) => {
    const privateText = diagnostic + ' private prompt test-credential';
    const output = source === 'stderr' ? privateText : JSON.stringify({ type: source, error: { message: privateText } });
    await binary(`process.${source === 'stderr' ? 'stderr' : 'stdout'}.write(${JSON.stringify(output)}); process.exitCode = 1;`);
    const failure = await runCodexJson(key, 'decide', 'input', schema).catch(error => error);
    expect(failure).toMatchObject({ errorClass });
    expect(failure).toMatchObject({ message: expect.not.stringContaining('private prompt') });
    expect(failure).toMatchObject({ message: expect.not.stringContaining(key) });
  });

  it('terminates a stalled CLI process group and removes its directories', async () => {
    vi.stubEnv('SHLOOP_CODEX_TIMEOUT_MS', '1100');
    await binary(`
      // A surviving descendant would keep stdout open after its parent is killed.
      require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 60000)'], { stdio: ['ignore', 1, 2] });
      require('node:fs').writeFileSync(${JSON.stringify(marker)}, require('node:path').dirname(process.cwd()));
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
    await vi.advanceTimersByTimeAsync(1100);
    await done;
    await expect(access(cwd!)).rejects.toThrow();
  });

  it('reads a validated version and sanitizes unexpected CLI output', async () => {
    await binary("if (process.argv[2] !== '--version' || process.env.OPENAI_API_KEY) process.exit(1); console.log('codex-cli 0.174.0');");
    expect(await codexVersion()).toBe('0.174.0');
    await binary("console.log('private unexpected CLI output');");
    await expect(codexVersion()).rejects.toThrow('Codex CLI version could not be verified');
  });

  it('reads the final schema answer separately from usage events and checks timeout bounds', async () => {
    await binary(`
      const args = process.argv.slice(2);
      if (!args.includes('--json')) process.exit(1);
      require('node:fs').writeFileSync(args[args.indexOf('--output-last-message')+1], JSON.stringify({ index: 3 }));
      console.log(JSON.stringify({ type: 'turn.completed', usage: {input_tokens: 70, cached_input_tokens: 25, output_tokens: 8} }));
    `);
    const meter = vi.fn();
    await expect(runCodexJson(key, 'plan', 'input', schema, undefined, meter)).resolves.toEqual({ index: 3 });
    expect(meter).toHaveBeenCalledWith({inputTokens:70, cachedInputTokens:25, outputTokens:8});
    vi.stubEnv('SHLOOP_CODEX_TIMEOUT_MS', undefined);
    vi.stubEnv('SHLOOP_ASTRA_TIMEOUT_MS', undefined);
    expect(astraTimeoutMs()).toBe(45000);
    vi.stubEnv('SHLOOP_ASTRA_TIMEOUT_MS', '800');
    expect(astraTimeoutMs()).toBe(800);
    vi.stubEnv('SHLOOP_CODEX_TIMEOUT_MS', '1200');
    expect(astraTimeoutMs()).toBe(1200);
    for (const value of ['-1', '0', 'bad', '1.5', '2147483648']) {
      vi.stubEnv('SHLOOP_CODEX_TIMEOUT_MS', value);
      expect(astraTimeoutMs).toThrow('SHLOOP_CODEX_TIMEOUT_MS');
    }
  });

  it('reports missing configuration or CLI without child diagnostics', async () => {
    await expect(runCodexJson('', 'decide', 'input', schema)).rejects.toThrow('Codex API key is missing');
    vi.stubEnv('PATH', dir);
    await expect(runCodexJson(key, 'decide', 'input', schema)).rejects.toThrow('Codex CLI could not start');
  });
});
