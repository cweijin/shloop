export interface RouteStats {
  calls: number; successes: number; failures: number; retries: number; p50Ms: number; p95Ms: number; model: string;
  usage?: { inputTokens: number; cachedInputTokens: number; outputTokens: number; reportedCalls: number };
}
export interface Counters { decisions: RouteStats; astra: RouteStats }

export function validUsage(stats: RouteStats) {
  const u = stats.usage;
  return !!u && [u.inputTokens, u.cachedInputTokens, u.outputTokens, u.reportedCalls]
    .every(n => Number.isSafeInteger(n) && n >= 0) &&
    u.cachedInputTokens <= u.inputTokens && u.reportedCalls <= stats.calls;
}

export function estimatedCost(counters: Counters | undefined) {
  if (!counters) return 'unavailable (route counters missing)';
  let usd = 0;
  const terms: string[] = [];
  for (const route of ['decisions', 'astra'] as const) {
    const stats = counters[route];
    if (!stats.calls) continue;
    const perAttempt = process.env['SMOKE_' + route.toUpperCase() + '_USD_PER_ATTEMPT'];
    if (perAttempt?.trim() && Number.isFinite(Number(perAttempt)) && Number(perAttempt) >= 0) {
      usd += stats.calls * Number(perAttempt);
      continue;
    }
    const usage = stats.usage;
    if (!usage || usage.reportedCalls < stats.calls) {
      terms.push(stats.calls + ' × SMOKE_' + route.toUpperCase() + '_USD_PER_ATTEMPT (incomplete token metering)');
      continue;
    }
    const units = [usage.inputTokens - usage.cachedInputTokens, usage.cachedInputTokens, usage.outputTokens];
    for (const [i, suffix] of ['INPUT', 'CACHED_INPUT', 'OUTPUT'].entries()) {
      if (units[i] === 0) continue;
      const variable = 'SHLOOP_' + route.toUpperCase() + '_' + suffix + '_USD_PER_MTOK';
      const rate = process.env[variable];
      if (rate === undefined || rate.trim() === '' || !Number.isFinite(Number(rate)) || Number(rate) < 0) {
        terms.push(units[i] + '/1M × ' + variable);
      } else { usd += units[i] * Number(rate) / 1_000_000; }
    }
  }
  return 'USD ' + usd.toFixed(6) + (terms.length ? ' + ' + terms.join(' + ') + ' (supply account rates for a numeric total)' : '');
}
