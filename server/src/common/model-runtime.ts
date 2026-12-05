import { APIConnectionError, APIConnectionTimeoutError } from 'openai';

export const hostedModels = { decisions: 'gpt-6-luna', astra: 'gpt-6.2-astra' } as const;
export type HostedEngine = keyof typeof hostedModels;
export type ModelMode = 'off' | 'auto' | 'required';

export function modelMode(): ModelMode {
  const value = process.env.SHLOOP_MODEL_MODE ?? 'auto';
  if (value === 'auto' || value === 'off' || value === 'required') return value;
  throw new Error('SHLOOP_MODEL_MODE must be off, auto or required');
}

type ErrorClass = 'authentication' | 'rate_limit' | 'timeout' | 'unavailable' | 'invalid_response' | 'provider_error';

export class HostedModelError extends Error {
  constructor(readonly errorClass: ErrorClass) {
    super('Hosted model failed (' + errorClass + ')');
    this.name = 'HostedModelError';
  }
}

/** Provider messages, cause chains and response bodies may contain input data. */
export function safeModelError(error: unknown): HostedModelError {
  if (error instanceof HostedModelError) return error;
  const status = error && typeof error === 'object' && 'status' in error ? error.status : undefined;
  if (status === 401 || status === 403) return new HostedModelError('authentication');
  if (status === 429) return new HostedModelError('rate_limit');
  if (status === 408 || error instanceof APIConnectionTimeoutError || (error instanceof Error && error.name === 'TimeoutError')) {
    return new HostedModelError('timeout');
  }
  if (error instanceof Error) {
    if (error.message === 'Codex request timed out') return new HostedModelError('timeout');
    if (error.message === 'Codex CLI could not start' || error instanceof APIConnectionError) return new HostedModelError('unavailable');
    if (error.message === 'Codex returned invalid JSON' || error.message === 'Codex response exceeded the size limit') {
      return new HostedModelError('invalid_response');
    }
  }
  return new HostedModelError('provider_error');
}

export interface TokenUsage { inputTokens: number; cachedInputTokens: number; outputTokens: number }

export class RouteCounters {
  private readonly latencies = new Map<number, number>();
  private readonly usage = { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, reportedCalls: 0 };
  calls = 0;
  successes = 0;
  failures = 0;
  retries = 0;

  recordLatency(ms: number) {
    const elapsed = Math.max(0, Math.round(ms));
    this.latencies.set(elapsed, (this.latencies.get(elapsed) ?? 0) + 1);
  }

  recordUsage(usage: TokenUsage) {
    if (![usage.inputTokens, usage.cachedInputTokens, usage.outputTokens].every(n => Number.isSafeInteger(n) && n >= 0)
      || usage.cachedInputTokens > usage.inputTokens) return;
    this.usage.inputTokens += usage.inputTokens;
    this.usage.cachedInputTokens += usage.cachedInputTokens;
    this.usage.outputTokens += usage.outputTokens;
    this.usage.reportedCalls++;
  }

  snapshot(engine: HostedEngine) {
    const total = this.successes + this.failures;
    const sorted = [...this.latencies].sort(([a], [b]) => a - b);
    const percentile = (fraction: number) => {
      let rank = Math.ceil(fraction * total);
      for (const [latency, count] of sorted) {
        rank -= count;
        if (rank <= 0) return latency;
      }
      return 0;
    };
    return { model: hostedModels[engine], calls: this.calls, successes: this.successes,
      failures: this.failures, retries: this.retries, p50Ms: percentile(.5), p95Ms: percentile(.95), usage: { ...this.usage } };
  }
}
