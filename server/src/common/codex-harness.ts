import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, isAbsolute, join } from 'node:path';

const maxOutputBytes = 256 * 1024;
const timeoutMs = 180_000;

const disabled = ['shell_tool', 'unified_exec', 'shell_snapshot', 'view_image', 'code_mode', 'code_mode_host',
  'multi_agent', 'multi_agent_v2', 'apps', 'plugins', 'remote_plugin', 'hooks', 'skill_mcp_dependency_install',
  'computer_use', 'browser_use', 'browser_use_external', 'in_app_browser', 'image_generation'];
const settings = ['approval_policy="never"', 'forced_login_method="api"', 'model_reasoning_effort="xhigh"',
  'web_search="disabled"', 'mcp_servers={}', 'apps._default.enabled=false', 'skills.bundled.enabled=false',
  'features.skip_host_skill_discovery=true', 'project_doc_max_bytes=0', 'shell_environment_policy.inherit="none"',
  'history.persistence="none"', 'analytics.enabled=false', 'otel.log_user_prompt=false'];

async function invoke(args: string[], cwd: string, env: NodeJS.ProcessEnv, prompt: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const group = process.platform !== 'win32';
    const child = spawn('codex', args, { cwd, env, detached: group, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
    const chunks: Buffer[] = [];
    let bytes = 0;
    let failure: Error | undefined;
    const stop = (message: string) => {
      if (failure) return;
      failure = new Error(message);
      if (!child.pid) return;
      try {
        // The npm launcher may create a second process for the native CLI.
        if (group) process.kill(-child.pid, 'SIGKILL');
        else child.kill('SIGKILL');
      } catch { /* The process may already have exited. */ }
    };
    const timer = setTimeout(() => stop('Codex request timed out'), timeoutMs);
    child.once('error', () => { clearTimeout(timer); reject(new Error('Codex CLI could not start')); });
    child.stdout.on('data', (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > maxOutputBytes) stop('Codex response exceeded the size limit');
      else chunks.push(chunk);
    });
    child.stdin.on('error', () => stop('Codex request could not be delivered'));
    child.once('close', code => {
      clearTimeout(timer);
      if (failure) reject(failure);
      else if (code !== 0) reject(new Error('Codex request failed'));
      else resolve(Buffer.concat(chunks));
    });
    child.stdin.end(prompt);
  });
}

/** Run a single isolated Codex turn. Buyer data stays on stdin; an API key is scoped to this invocation. */
export async function runCodexJson<T>(apiKey: string, instructions: string, input: string,
  schema: Record<string, unknown>): Promise<T> {
  if (!apiKey.trim()) throw new Error('Codex API key is missing');
  const directory = await mkdtemp(join(tmpdir(), 'shloop-codex-'));
  try {
    const cwd = join(directory, 'workspace'), home = join(directory, 'home'), state = join(directory, 'state');
    const schemaFile = join(directory, 'output.schema.json');
    await Promise.all([cwd, home, state].map(path => mkdir(path, { mode: 0o700 })));
    await writeFile(schemaFile, JSON.stringify(schema), { mode: 0o600 });
    const args = ['exec', '--strict-config', '--ephemeral', '--ignore-user-config', '--ignore-rules', '--skip-git-repo-check',
      '--sandbox', 'read-only', '--model', 'gpt-6.2-astra', '--output-schema', schemaFile, '--color', 'never',
      ...disabled.flatMap(feature => ['--disable', feature]), ...settings.flatMap(setting => ['-c', setting]), '-'];
    const env = { HOME: home, CODEX_HOME: state, TMPDIR: directory, CODEX_API_KEY: apiKey.trim(),
      PATH: (process.env.PATH ?? '').split(delimiter).filter(isAbsolute).join(delimiter), LANG: 'C', NO_COLOR: '1' };
    const response = await invoke(args, cwd, env, JSON.stringify({ instructions, input }));
    try {
      return JSON.parse(response.toString('utf8')) as T;
    } catch { throw new Error('Codex returned invalid JSON'); }
  } finally {
    await rm(directory, { force: true, recursive: true });
  }
}
