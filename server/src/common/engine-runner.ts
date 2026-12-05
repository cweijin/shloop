import { setTimeout as sleep } from 'node:timers/promises';
import OpenAI from 'openai';

type FailureCode = 'configuration' | 'disabled' | 'invalid_input' | 'invalid_response' |
  'timeout' | 'rate_limited' | 'quota_exceeded' | 'unavailable' | 'provider_error';
type ErrorClass = 'timeout' | 'rate_limit' | 'unavailable' | 'authentication' | 'quota_exceeded' | 'invalid_response' | 'provider_error';
export interface TokenUsage { inputTokens: number; cachedInputTokens: number; outputTokens: number }

const stageError: Record<FailureCode, ErrorClass> = {
  configuration: 'unavailable', disabled: 'unavailable', invalid_input: 'invalid_response',
  invalid_response: 'invalid_response', timeout: 'timeout', rate_limited: 'rate_limit',
  unavailable: 'unavailable', quota_exceeded: 'quota_exceeded', provider_error: 'provider_error',
};

export class EngineFailure extends Error {
  constructor(readonly code: FailureCode, message: string, readonly errorClass = stageError[code]) { super(message); }
}

function safeFailure(error: unknown) {
  if (error instanceof EngineFailure) return error;
  if (error instanceof OpenAI.APIConnectionTimeoutError) return new EngineFailure('timeout', 'Model request timed out');
  if (error instanceof OpenAI.APIConnectionError) return new EngineFailure('unavailable', 'Model service unavailable');
  if (error instanceof OpenAI.APIError) {
    if (error.code === 'insufficient_quota') return new EngineFailure('quota_exceeded', 'Model quota exceeded');
    if (error.status === 401 || error.status === 403) return new EngineFailure('provider_error', 'Model authentication failed', 'authentication');
    if (error.status === 429) return new EngineFailure('rate_limited', 'Model request rate limited');
    if (error.status === 408) return new EngineFailure('timeout', 'Model request timed out');
    if (error.status === 409 || (error.status ?? 0) >= 500) return new EngineFailure('unavailable', 'Model service unavailable', 'provider_error');
  }
  if (error instanceof Error) {
    if (error.message === 'Codex request timed out') return new EngineFailure('timeout', 'Codex request timed out');
    if (error.message === 'Codex CLI could not start') return new EngineFailure('unavailable', 'Codex CLI could not start');
    if (error.message === 'Codex returned invalid JSON' || error.message === 'Codex response exceeded the size limit') {
      return new EngineFailure('invalid_response', 'Codex returned invalid output');
    }
  }
  return new EngineFailure('provider_error', 'Hosted model failed (provider_error)');
}

export class EngineRunner {
  private calls = 0;
  private attempts = 0;
  private retries = 0;
  private succeeded = 0;
  private failed = 0;
  private failedAttempts = 0;
  private lastFailure: { code: FailureCode; at: string } | null = null;
  private readonly latencies: number[] = [];
  private readonly attemptLatencies = new Map<number, number>();
  private readonly usage = { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, reportedCalls: 0 };

  async run<T>(operation: () => Promise<T>, hosted = false, validate?: (value: T) => boolean | void): Promise<T> {
    const start = performance.now();
    this.calls++;
    try {
      for (let attempt = 0; ; attempt++) {
        this.attempts++;
        const started = performance.now();
        try {
          const value = await operation();
          if (validate) {
            try { if (validate(value) === false) throw new Error(); }
            catch { throw new EngineFailure('invalid_response', 'Model response did not meet stage requirements'); }
          }
          this.succeeded++;
          return value;
        } catch (error) {
          const failure = safeFailure(error);
          this.failedAttempts++;
          this.lastFailure = { code: failure.code, at: new Date().toISOString() };
          const transient = ['timeout', 'rate_limited', 'unavailable'].includes(failure.code);
          if (attempt > 0 || failure.errorClass === 'quota_exceeded' || failure.errorClass === 'authentication' || (!hosted && !transient)) {
            this.failed++;
            throw failure;
          }
        } finally {
          const ms = Math.round(performance.now() - started);
          this.attemptLatencies.set(ms, (this.attemptLatencies.get(ms) ?? 0) + 1);
        }
        await sleep(200 + Math.floor(Math.random() * 150));
        this.retries++;
      }
    } finally {
      if (this.latencies.length === 1024) this.latencies.shift();
      this.latencies.push(Math.round(performance.now() - start));
    }
  }

  recordUsage(usage: TokenUsage) {
    if (![usage.inputTokens, usage.cachedInputTokens, usage.outputTokens].every(n => Number.isSafeInteger(n) && n >= 0)
      || usage.cachedInputTokens > usage.inputTokens) return;
    this.usage.inputTokens += usage.inputTokens;
    this.usage.cachedInputTokens += usage.cachedInputTokens;
    this.usage.outputTokens += usage.outputTokens;
    this.usage.reportedCalls++;
  }

  /** Physical attempts drive the smoke accounting. Diagnostics reports completed logical requests separately. */
  counters(model: string) {
    const sorted = [...this.attemptLatencies].sort(([a], [b]) => a - b);
    const percentile = (fraction: number) => {
      let rank = Math.ceil(fraction * (this.succeeded + this.failedAttempts));
      for (const [latency, count] of sorted) {
        rank -= count;
        if (rank <= 0) return latency;
      }
      return 0;
    };
    return { model, calls: this.attempts, successes: this.succeeded, failures: this.failedAttempts, retries: this.retries,
      p50Ms: percentile(.5), p95Ms: percentile(.95), usage: { ...this.usage } };
  }

  report(model: string | null) {
    const sorted = this.latencies.toSorted((a, b) => a - b);
    const percentile = (p: number) => sorted[Math.ceil(sorted.length * p) - 1] ?? null;
    return { model, calls: this.calls, attempts: this.attempts, retries: this.retries, succeeded: this.succeeded,
      failed: this.failed, lastFailure: this.lastFailure, latencyMs: { samples: sorted.length, p50: percentile(0.5), p95: percentile(0.95) } };
  }
}
