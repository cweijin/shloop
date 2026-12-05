import type * as Contract from '@contracts/index';
import { recordedAttempts, type LoopAttempt, type LessonEvidence } from './agentic-loop';
import { comparisonView, proposalView } from './contract-views';
import { productId } from './format';
import type { Experiment, Proposal } from './types';

export type JournalAttempt = {
  proposal: Contract.Proposal;
  verdict: Contract.Verdict;
  baseVersion: string;
  experimentId?: string;
  evaluations?: (Contract.Evaluation & { experimentId: string })[];
  lesson?: LessonEvidence & {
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

export function savedExperiment(
  row: JournalAttempt,
  proposal: Proposal,
  id = row.lesson?.experimentId ?? row.experimentId,
): Experiment | null {
  const lesson = row.lesson?.experimentId === id ? row.lesson : undefined;
  const evaluation = row.evaluations?.findLast(entry => entry.experimentId === id);
  const record = lesson ?? evaluation;
  if (!record) return null;
  const result = comparisonView(record.comparison);
  const outcomes = { promote: 'promoted', demote: 'demoted', hold: 'held' } as const;
  return {
    id: record.experimentId,
    proposal,
    controlVersionId: lesson?.controlVersionId ?? row.baseVersion,
    status: lesson ? outcomes[lesson.decision.outcome] ?? 'awaiting_outcome' : 'awaiting_outcome',
    recordedAt: lesson?.at,
    targetPerArm: lesson?.target,
    evaluations: row.evaluations?.filter(entry => entry.experimentId === id),
    savedLook: lesson ? undefined : evaluation?.look,
    buyersPerArm: result ? { A: result.a.buyers, B: result.b.buyers } : null,
    finished: lesson?.finished,
    result,
    decision: record.decision,
  };
}

export function journalHistory(rows: JournalAttempt[], liveTests: Experiment[]): HistoryAttempt[] {
  const liveById = new Map(liveTests.map(test => [test.id, test]));
  const attempts = new Map<string, HistoryAttempt>(
    recordedAttempts([], liveTests).map(attempt => [attempt.proposal.id, attempt]),
  );
  for (const row of rows) {
    const proposal = proposalView(row.proposal);
    const live = row.experimentId ? liveById.get(row.experimentId) : attempts.get(proposal.id)?.test;
    const test = live && !row.lesson ? live : savedExperiment(row, proposal) ?? undefined;
    attempts.set(proposal.id, {
      id: 'proposal:' + proposal.id,
      product: productId(proposal),
      proposal,
      verdict: row.verdict,
      baseVersion: row.baseVersion,
      lesson: row.lesson,
      test,
      awaitingRecordedOutcome: !!row.experimentId && !test,
    });
  }
  return [...attempts.values()];
}
