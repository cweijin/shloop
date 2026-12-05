export interface RunEngines {
  mode: string;
  failures: number;
  fallbacks: number;
  pending: number;
  modelFailedIssues?: number;
  stages?: Partial<Record<'planning' | 'seller_rules', { model_failed?: number }>>;
}

export interface RunIssue {
  status: string;
  failure?: { stage: string; errorClass: string };
}

// Planning and seller checks can recover on the same issue. Tagging and lesson failures cannot.
export function hasPermanentStageFailure(engines: RunEngines) {
  const retriesTracked = Number.isSafeInteger(engines.modelFailedIssues);
  const recoverable = retriesTracked ? (engines.stages?.planning?.model_failed ?? 0) +
    (engines.stages?.seller_rules?.model_failed ?? 0) : 0;
  return engines.mode !== 'required' || engines.fallbacks !== 0 || engines.failures !== recoverable;
}

export function runOutcome(tagsComplete: boolean, permanentStageFailure: boolean, engines: RunEngines,
  issues: RunIssue[], failedTrials: number) {
  const reasons: string[] = [];
  if (!tagsComplete) reasons.push('incomplete buyer tags');
  if (permanentStageFailure) reasons.push('a required hosted stage failed or used a fallback');
  if (engines.pending) reasons.push(engines.pending + ' pending stages');
  if (failedTrials) reasons.push(failedTrials + ' failed A/B ' + (failedTrials === 1 ? 'test' : 'tests'));
  const failures = new Map<string, number>();
  for (const issue of issues.filter(i => i.status === 'model_failed')) {
    const stage = issue.failure?.stage === 'seller_rules' ? 'seller-rule' : issue.failure?.stage ?? 'model';
    const reason = stage + ' (' + (issue.failure?.errorClass ?? 'unknown').replaceAll('_', ' ') + ')';
    failures.set(reason, (failures.get(reason) ?? 0) + 1);
  }
  for (const [reason, count] of failures) reasons.push(count + ' ' + reason);
  return { complete: !reasons.length, detail: reasons.length ? 'Simulation incomplete — ' + reasons.join(', ') + '.' : 'Simulation complete.' };
}
