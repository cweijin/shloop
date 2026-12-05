import { productId } from './format';
import { experimentStatus } from './experiment-status';
import type { Experiment, Proposal, Suggestion, TopicGroup } from './types';

export const triggerThreshold = 5;
export const steps = ['Trigger', 'Diagnose', 'Propose', 'Validate', 'A/B test', 'Decide & publish', 'Learn'] as const;
export type Step = (typeof steps)[number];

export type LessonEvidence = {
  at: string;
  takeaway?: string;
  reviewedBy?: string;
  model?: string | null;
  status?: string;
  errorClass?: string;
  reviewPending?: boolean;
  publishedVersionId?: string;
};

export type ParkedIssue = {
  trigger: { productId: string | null; topic: string; customers: number };
  status: string;
  reason?: string;
  failure?: { stage?: string; errorClass?: string; model?: string | null };
};

export type Loop = {
  id: string;
  product: string;
  group?: TopicGroup;
  proposal?: Proposal;
  verdict?: Suggestion['verdict'];
  test?: Experiment;
  baseVersion?: string;
  lesson?: LessonEvidence;
  issue?: ParkedIssue;
  awaitingRecordedOutcome?: boolean;
};

export type LoopAttempt = Loop & { proposal: Proposal };

export function loopProgress(loop?: Loop) {
  if (loop?.issue) {
    const { status, failure } = loop.issue;
    if (status === 'not_measurable') return { completed: 4, label: 'Awaiting measurable demand' };
    if (status === 'exhausted') return { completed: 2, label: 'Grounded changes exhausted' };
    if (status === 'model_failed') return {
      completed: failure?.stage === 'seller_rules' ? 3 : 1, label: 'Model stage failed',
    };
    return { completed: 1, label: 'Status unavailable' };
  }
  if (loop?.verdict?.status === 'fail') return { completed: 3, label: 'Blocked by rules' };
  if (loop?.test) {
    const { phase, loopLabel } = experimentStatus(loop.test.status);
    if (loop.test.status === 'model_failed') return { completed: 4, label: loopLabel };
    if (phase === 'finished') {
      const learned = !!loop.lesson?.takeaway?.trim() && !loop.lesson.reviewPending && !loop.lesson.status;
      const label = loop.test.status === 'promoted'
        ? (loop.lesson?.publishedVersionId ? 'Winning change published' : 'Version B won') : loopLabel;
      return { completed: learned ? 7 : 6, label };
    }
    return { completed: 4, label: loopLabel };
  }
  if (loop?.awaitingRecordedOutcome) return { completed: 4, label: 'Awaiting recorded outcome' };
  if (loop?.verdict?.status === 'pass')
    return { completed: 4, label: 'Awaiting A/B test' };
  if (loop?.proposal) return { completed: 3, label: 'Awaiting validation' };
  if ((loop?.group?.count ?? 0) >= triggerThreshold)
    return { completed: 1, label: 'Threshold reached' };
  return { completed: 0, label: 'Gathering questions' };
}

export function recordedAttempts(suggestions: Suggestion[], tests: Experiment[], groups: TopicGroup[] = []) {
  const topics = new Map(groups.map((group) => [group.id, group]));
  const byProposal = new Map<string, LoopAttempt>();
  function add(proposal: Proposal, details: Pick<Loop, 'verdict' | 'test'>) {
    const group = topics.get(proposal.triggerId);
    byProposal.set(proposal.id, {
      id: 'proposal:' + proposal.id,
      product: productId(proposal),
      group,
      proposal,
      ...byProposal.get(proposal.id),
      ...details,
    });
  }
  for (const { proposal, verdict } of suggestions) {
    // A stock enquiry with no proposed change or verdict is only a buyer request.
    if (proposal.topic === 'demand_gap' && !proposal.patches.length && !verdict) continue;
    add(proposal, { verdict });
  }
  for (const test of tests) add(test.proposal, { test });
  return [...byProposal.values()];
}

export const loopGroups = ['In progress', 'Finished', 'Gathering questions'] as const;
export function loopGroup(loop: Loop): typeof loopGroups[number] {
  if (loop.test && experimentStatus(loop.test.status).phase === 'finished') return 'Finished';
  if (loop.verdict?.status === 'fail' || loop.issue?.status === 'exhausted') return 'Finished';
  return loop.issue || loop.proposal || loop.test || (loop.group?.count ?? 0) >= triggerThreshold
    ? 'In progress' : 'Gathering questions';
}
function isRunning(loop: Loop) {
  return loop.test?.status === 'running' || loop.test?.status === 'evaluating';
}
export function defaultLoop(loops: Loop[]) {
  return loops.find(isRunning) ?? loops.find(loop => loop.test?.status === 'promoted')
    ?? loops.find(loop => loop.test && experimentStatus(loop.test.status).phase === 'finished')
    ?? loops.find(loop => loopGroup(loop) === 'Finished') ?? loops[0];
}
function recordedTime(loop: Loop) {
  const at = loop.lesson?.at ?? loop.test?.finishedAt ?? loop.test?.recordedAt ?? loop.proposal?.createdAt;
  return at ? Date.parse(at) || 0 : 0;
}

export function merchantLoops(groups: TopicGroup[], suggestions: Suggestion[], tests: Experiment[],
  history: LoopAttempt[] = [], issues: ParkedIssue[] = []): Loop[] {
  const attempts = new Map(recordedAttempts(suggestions, tests, groups).map(a => [a.proposal.id, a]));
  for (const past of history) {
    const live = attempts.get(past.proposal.id);
    attempts.set(past.proposal.id, { ...live, ...past, group: live?.group ?? groups.find(g => g.id === past.proposal.triggerId),
      test: past.lesson ? past.test ?? live?.test : live?.test ?? past.test,
      awaitingRecordedOutcome: !live?.test && past.awaitingRecordedOutcome });
  }
  const loops: Loop[] = [...attempts.values()].filter(({ proposal, group, test }) => {
    if (proposal.topic === 'demand_gap' || group?.topic === 'demand_gap' || group?.topic === 'none') return false;
    const buyers = proposal.buyerCount ?? group?.count;
    return test || buyers === undefined || buyers >= triggerThreshold;
  });
  const represented = new Set(
    loops.filter((loop) => loop.test?.status !== 'demoted').map((loop) => loop.proposal?.triggerId),
  );
  for (const issue of issues) {
    const id = (issue.trigger.productId ?? 'store') + '-' + issue.trigger.topic;
    const group = groups.find(g => g.id === id) ?? { id, productId: issue.trigger.productId ?? 'store',
      topic: issue.trigger.topic, count: issue.trigger.customers };
    represented.add(id);
    loops.push({ id: 'issue:' + id, product: group.productId, group, issue });
  }
  for (const group of groups) {
    if (!['none', 'demand_gap', 'policy_misleading'].includes(group.topic) && !represented.has(group.id))
      loops.push({ id: 'topic:' + group.id, product: group.productId, group });
  }
  return loops.sort(
    (a, b) =>
      loopGroups.indexOf(loopGroup(a)) - loopGroups.indexOf(loopGroup(b)) ||
      Number(isRunning(b)) - Number(isRunning(a)) ||
      (loopGroup(a) === 'Gathering questions' ? (b.group?.count ?? 0) - (a.group?.count ?? 0) : recordedTime(b) - recordedTime(a)) ||
      a.id.localeCompare(b.id),
  );
}
