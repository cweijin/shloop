import { setTimeout as sleep } from 'node:timers/promises';
import OpenAI from 'openai';

type FailureCode = 'configuration' | 'disabled' | 'invalid_input' | 'invalid_response' |
  'timeout' | 'rate_limited' | 'unavailable' | 'provider_error';

export class EngineFailure extends Error {
  constructor(readonly code: FailureCode, message: string) { super(message); }
}

function safeFailure(error: unknown) {
  if (error instanceof EngineFailure) return error;
  if (error instanceof OpenAI.APIConnectionTimeoutError) return new EngineFailure('timeout', 'Model request timed out');
  if (error instanceof OpenAI.APIConnectionError) return new EngineFailure('unavailable', 'Model service unavailable');
  if (error instanceof OpenAI.APIError) {
    if (error.status === 429) return new EngineFailure('rate_limited', 'Model request rate limited');
    if (error.status === 408) return new EngineFailure('timeout', 'Model request timed out');
    if (error.status === 409 || (error.status ?? 0) >= 500) return new EngineFailure('unavailable', 'Model service unavailable');
  }
  return new EngineFailure('provider_error', 'Model request failed');
}

// Count all calls and keep recent end-to-end latencies, including retry time, in bounded memory.
export class EngineRunner {
  private calls = 0;
  private attempts = 0;
  private retries = 0;
  private succeeded = 0;
  private failed = 0;
  private lastFailure: { code: FailureCode; at: string } | null = null;
  private readonly latencies: number[] = [];

  async run<T>(operation: () => Promise<T>): Promise<T> {
    const start = performance.now();
    this.calls++;
    try {
      for (let attempt = 0; ; attempt++) {
        this.attempts++;
        try {
          const value = await operation();
          this.succeeded++;
          return value;
        } catch (error) {
          const failure = safeFailure(error);
          this.lastFailure = { code: failure.code, at: new Date().toISOString() };
          const transient = ['timeout', 'rate_limited', 'unavailable'].includes(failure.code);
          if (attempt > 0 || !transient) {
            this.failed++;
            throw failure;
          }
          this.retries++;
          await sleep(100 + Math.floor(Math.random() * 200));
        }
      }
    } finally {
      if (this.latencies.length === 1024) this.latencies.shift();
      this.latencies.push(Math.round(performance.now() - start));
    }
  }

  report(model: string | null) {
    const sorted = this.latencies.toSorted((a, b) => a - b);
    const percentile = (p: number) => sorted[Math.ceil(sorted.length * p) - 1] ?? null;
    return { model, calls: this.calls, attempts: this.attempts, retries: this.retries, succeeded: this.succeeded,
      failed: this.failed, lastFailure: this.lastFailure, latencyMs: { samples: sorted.length, p50: percentile(0.5), p95: percentile(0.95) } };
  }
}
