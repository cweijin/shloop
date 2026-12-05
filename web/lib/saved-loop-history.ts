import type * as Contract from '@contracts/index';
import { recordedAttempts, type LoopAttempt } from './agentic-loop';
import { comparisonView, proposalView } from './contract-views';
import { productId } from './format';
import type { Experiment, Proposal } from './types';

export type JournalAttempt = {
  proposal: Contract.Proposal;
  verdict: Contract.Verdict;
  baseVersion: string;
  experimentId?: string;
  lesson?: {
    experimentId: string;
    at: string;
    decision: Contract.Decision;
    comparison: Contract.Comparison | null;
    controlVersionId?: string;
    target?: number;
    finished?: Contract.Experiment['finished'];
  };
};

export type HistoryAttempt = LoopAttempt & { awaitingRecordedOutcome?: boolean };

export function savedExperiment(row: JournalAttempt, proposal: Proposal): Experiment | null {
  const { lesson } = row;
  if (!lesson) return null;
  const result = comparisonView(lesson.comparison);
  const outcomes = { promote: 'promoted', demote: 'demoted', hold: 'held' } as const;
  return {
    id: lesson.experimentId,
    proposal,
    controlVersionId: lesson.controlVersionId ?? row.baseVersion,
    status: outcomes[lesson.decision.outcome],
    recordedAt: lesson.at,
    buyersPerArm: result ? { A: result.a.buyers, B: result.b.buyers } : null,
    finished: lesson.finished,
    targetPerArm: lesson.target,
    result,
    decision: lesson.decision,
  };
}

export function journalHistory(rows: JournalAttempt[], liveTests: Experiment[]): HistoryAttempt[] {
  const attempts = new Map<string, HistoryAttempt>(
    recordedAttempts([], liveTests).map(attempt => [attempt.proposal.id, attempt]),
  );
  for (const row of rows) {
    const proposal = proposalView(row.proposal);
    const test = savedExperiment(row, proposal) ?? attempts.get(proposal.id)?.test;
    attempts.set(proposal.id, {
      id: 'proposal:' + proposal.id,
      product: productId(proposal),
      proposal,
      verdict: row.verdict,
      test,
      awaitingRecordedOutcome: !!row.experimentId && !test,
    });
  }
  return [...attempts.values()];
}
