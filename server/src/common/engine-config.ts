import { accessSync, constants, statSync } from 'node:fs';
import { delimiter, isAbsolute, join } from 'node:path';

export const decisionsModel = 'gpt-6-luna';
export const astraModel = 'gpt-6.2-astra';
export const decisionsTimeoutMs = 30_000;

export function engineMode(): 'off' | 'auto' | 'required' {
  const mode = process.env.SHLOOP_LLM_MODE ?? 'auto';
  if (mode === 'off' || mode === 'auto' || mode === 'required') return mode;
  throw new Error('SHLOOP_LLM_MODE must be off, auto or required');
}

export function astraTimeoutMs() {
  const value = Number(process.env.SHLOOP_ASTRA_TIMEOUT_MS ?? 45_000);
  if (!Number.isSafeInteger(value) || value <= 0 || value > 2_147_483_647) {
    throw new Error('SHLOOP_ASTRA_TIMEOUT_MS must be a positive timer duration');
  }
  return value;
}

export function executablePath() {
  return (process.env.PATH ?? '').split(delimiter).filter(isAbsolute).join(delimiter);
}

export function codexAvailable() {
  const name = process.platform === 'win32' ? 'codex.exe' : 'codex';
  return executablePath().split(delimiter).filter(Boolean).some(directory => {
    const path = join(directory, name);
    try {
      accessSync(path, constants.X_OK);
      return statSync(path).isFile();
    } catch { return false; }
  });
}
