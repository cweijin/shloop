export function demoModelSettings(env) {
  if (env.OPENAI_API_KEY?.trim()) return { SHLOOP_MODEL_MODE: 'required', SHLOOP_CODEX_TIMEOUT_MS: '240000' };
  const mode = env.SHLOOP_MODEL_MODE || 'off';
  if (mode === 'required') throw new Error('Required mode needs OPENAI_API_KEY');
  if (!['off', 'auto'].includes(mode)) throw new Error('Invalid SHLOOP_MODEL_MODE');
  return { SHLOOP_MODEL_MODE: mode };
}

export function checkRequiredStages(counts, final = false) {
  const recoverableFailures = (counts.stages.planning.model_failed ?? 0) + (counts.stages.seller_rules.model_failed ?? 0);
  // Older servers expose only cumulative failures. They cannot prove a failed issue recovered.
  const tracksRecovery = Number.isSafeInteger(counts.modelFailedIssues) && counts.modelFailedIssues >= 0;
  if (counts.fallbacks !== 0 || counts.failures !== (tracksRecovery ? recoverableFailures : 0) ||
      counts.stages.tagging.model_failed || counts.stages.lesson.model_failed) throw new Error('Strict agent stage failed');
  if (final && (counts.pending !== 0 || (tracksRecovery && counts.modelFailedIssues > 0))) {
    throw new Error('A required agent stage is still pending or failed');
  }
}
