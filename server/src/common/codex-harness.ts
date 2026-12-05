import { spawn, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { astraEffort, astraModel, astraTimeoutMs, executablePath } from './engine-config.js';
import { EngineFailure, type TokenUsage } from './engine-runner.js';

const maxOutputBytes = 256 * 1024;

const disabled = ['shell_tool', 'unified_exec', 'shell_snapshot', 'view_image', 'code_mode', 'code_mode_host',
  'multi_agent', 'multi_agent_v2', 'apps', 'plugins', 'remote_plugin', 'hooks', 'skill_mcp_dependency_install',
  'computer_use', 'browser_use', 'browser_use_external', 'in_app_browser', 'image_generation'];
const settings = ['approval_policy="never"', 'forced_login_method="api"',
  'web_search="disabled"', 'mcp_servers={}', 'apps._default.enabled=false', 'skills.bundled.enabled=false',
  'features.skip_host_skill_discovery=true', 'project_doc_max_bytes=0', 'shell_environment_policy.inherit="none"',
  'history.persistence="none"', 'analytics.enabled=false', 'otel.log_user_prompt=false'];

function exitFailure(stdout: Buffer, stderr: Buffer) {
  const diagnostics = [stderr.toString('utf8')];
  for (const line of stdout.toString('utf8').split('\n')) {
    let event;
    try { event = JSON.parse(line); } catch { continue; }
    if (event?.type === 'turn.failed' || event?.type === 'error') diagnostics.push(JSON.stringify(event.error ?? event.message ?? ''));
  }
  // CLI diagnostics may contain prompts or credentials. Only these fixed messages leave the harness.
  const message = diagnostics.join('\n');
  if (/insufficient_quota|billing_hard_limit_reached|exceeded your current quota|quota exceeded/i.test(message)) return new EngineFailure('quota_exceeded', 'Codex quota exceeded');
  if (/invalid_api_key|incorrect api key|unauthorized|\b(?:401|403) (?:unauthorized|forbidden)\b/i.test(message)) return new EngineFailure('provider_error', 'Codex authentication failed', 'authentication');
  if (/rate[_ -]?limit|too many requests|\b429\b/i.test(message)) return new EngineFailure('rate_limited', 'Codex rate limited');
  if (/timed? ?out|\b408\b/i.test(message)) return new EngineFailure('timeout', 'Codex request timed out');
  if (/service unavailable|connection (?:reset|refused)|stream disconnected|\b50[0-4]\b/i.test(message)) return new EngineFailure('unavailable', 'Codex service unavailable');
  return new EngineFailure('provider_error', 'Codex request failed');
}

async function invoke(args: string[], cwd: string, env: NodeJS.ProcessEnv, prompt: string, timeoutMs: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const group = process.platform !== 'win32';
    const child = spawn('codex', args, { cwd, env, detached: group, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    const chunks: Buffer[] = [];
    let stderr = Buffer.alloc(0);
    let bytes = 0;
    let failure: Error | undefined;
    const stop = (message: string) => {
      if (failure) return;
      failure = new Error(message);
      if (!child.pid) return;
      try {
        // The npm launcher may create a second process for the native CLI.
        if (group) process.kill(-child.pid, 'SIGKILL');
        else spawnSync('taskkill.exe', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore', windowsHide: true });
      } catch { /* The process may already have exited. */ }
    };
    const timer = setTimeout(() => stop('Codex request timed out'), timeoutMs);
    child.once('error', () => { clearTimeout(timer); reject(new Error('Codex CLI could not start')); });
    child.stderr.on('data', (chunk: Buffer) => { stderr = Buffer.concat([stderr, chunk]).subarray(-8192); });
    child.stdout.on('data', (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > maxOutputBytes) stop('Codex response exceeded the size limit');
      else chunks.push(chunk);
    });
    child.stdin.on('error', () => stop('Codex request could not be delivered'));
    child.once('close', code => {
      clearTimeout(timer);
      if (failure) reject(failure);
      else if (code !== 0) reject(exitFailure(Buffer.concat(chunks), stderr));
      else resolve(Buffer.concat(chunks));
    });
    child.stdin.end(prompt);
  });
}

export async function codexVersion(): Promise<string> {
  // The version check needs only the executable path; its stdout is untrusted.
  const output = await invoke(['--version'], tmpdir(), { PATH: executablePath(), LANG: 'C', NO_COLOR: '1' }, '', 5000);
  const match = /^(?:codex(?:-cli)?\s+)?(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?)$/.exec(output.toString('utf8').trim());
  if (!match) throw new Error('Codex CLI version could not be verified');
  return match[1];
}

/** Run a single isolated Codex turn. Buyer data stays on stdin; an API key is scoped to this invocation. */
export async function runCodexJson<T>(apiKey: string, instructions: string, input: string,
  schema: Record<string, unknown>, timeout = astraTimeoutMs(), meter?: (usage: TokenUsage) => void,
  effort?: string): Promise<T> {
  if (!apiKey.trim()) throw new Error('Codex API key is missing');
  const level = astraEffort(effort);
  const directory = await mkdtemp(join(tmpdir(), 'shloop-codex-'));
  try {
    const cwd = join(directory, 'workspace'), home = join(directory, 'home'), state = join(directory, 'state');
    const schemaFile = join(directory, 'output.schema.json');
    await Promise.all([cwd, home, state].map(path => mkdir(path, { mode: 0o700 })));
    await writeFile(schemaFile, JSON.stringify(schema), { mode: 0o600 });
    const finalFile = join(directory, 'last-message.json');
    const args = ['exec', '--strict-config', '--ephemeral', '--ignore-user-config', '--ignore-rules', '--skip-git-repo-check',
      '--sandbox', 'read-only', '--model', astraModel(), '-c', 'model_reasoning_effort=' + JSON.stringify(level),
      '--output-schema', schemaFile, '--color', 'never',
      ...(meter ? ['--json', '--output-last-message', finalFile] : []),
      ...disabled.flatMap(feature => ['--disable', feature]), ...settings.flatMap(setting => ['-c', setting]), '-'];
    const env = { HOME: home, CODEX_HOME: state, TMPDIR: directory, CODEX_API_KEY: apiKey.trim(),
      PATH: executablePath(), LANG: 'C', NO_COLOR: '1' };
    let response = await invoke(args, cwd, env, JSON.stringify({ instructions, input }), timeout);
    if (meter) {
      // Only numeric usage leaves this isolated turn. The final reply is read separately from the event stream.
      for (const line of response.toString('utf8').trim().split('\n')) {
        let event;
        try { event = JSON.parse(line); } catch { continue; }
        if (event?.type === 'turn.completed' && event.usage) {
          meter({ inputTokens: event.usage.input_tokens, cachedInputTokens: event.usage.cached_input_tokens ?? 0,
            outputTokens: event.usage.output_tokens });
          break;
        }
      }
      if ((await stat(finalFile)).size > maxOutputBytes) throw new Error('Codex response exceeded the size limit');
      response = await readFile(finalFile);
    }
    try {
      return JSON.parse(response.toString('utf8')) as T;
    } catch { throw new Error('Codex returned invalid JSON'); }
  } finally {
    await rm(directory, { force: true, recursive: true });
  }
}
