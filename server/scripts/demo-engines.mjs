export function demoModelSettings(env) {
  if (env.OPENAI_API_KEY?.trim()) return { SHLOOP_MODEL_MODE: 'required', SHLOOP_CODEX_TIMEOUT_MS: '240000' };
  const mode = env.SHLOOP_MODEL_MODE || 'off';
  if (mode === 'required') throw new Error('Required mode needs OPENAI_API_KEY');
  if (!['off', 'auto'].includes(mode)) throw new Error('Invalid SHLOOP_MODEL_MODE');
  return { SHLOOP_MODEL_MODE: mode };
}

export function checkDemoPreflight(health, mode, configuredModel) {
  const astra = configuredModel?.trim() || 'gpt-6.2-astra';
  if (health?.mode !== mode || (mode === 'required' && (health.decisions?.ok !== true || health.astra?.ok !== true ||
    health.decisions.model !== 'gpt-6-luna' || health.astra.model !== astra))) {
    throw new Error('Hosted preflight did not confirm both required model routes');
  }
}

export async function settleDemoEngines(request, mode, wait) {
  let lastFailures;
  for (;;) {
    // Empty intake waits for active work and lets the agent retry issues whose deadline has passed.
    await request('/agent/messages', []);
    const counts = await request('/agent/engines');
    if (mode !== 'required') return counts;
    checkRequiredStages(counts);
    if (!counts.modelFailedIssues) {
      checkRequiredStages(counts, true);
      return counts;
    }
    const failures = (await request('/agent/issues')).filter(issue => issue.status === 'model_failed');
    const deadlines = failures.map(issue => Date.parse(issue.nextRetryAt)).sort((a, b) => a - b);
    const state = JSON.stringify(deadlines);
    if (deadlines.length !== counts.modelFailedIssues || !deadlines.every(Number.isFinite) || state === lastFailures) {
      throw new Error('A required agent stage failed without another scheduled retry');
    }
    lastFailures = state;
    await wait(Math.max(0, deadlines[0] - Date.now() + 1));
  }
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
