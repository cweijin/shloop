import { productId } from './format';
import { experimentStatus } from './experiment-status';
import type { Experiment, Proposal, Suggestion, TopicGroup } from './types';

export const triggerThreshold = 5;
export const steps = ['Trigger', 'Diagnose', 'Propose', 'Validate', 'A/B test'] as const;
export type Step = (typeof steps)[number];

export type Loop = {
  id: string;
  product: string;
  group?: TopicGroup;
  proposal?: Proposal;
  verdict?: Suggestion['verdict'];
  test?: Experiment;
};

export type LoopAttempt = Loop & { proposal: Proposal };

export function loopProgress(loop?: Loop) {
  if (loop?.verdict?.status === 'fail') return { completed: 3, label: 'Blocked by rules', rank: 0 };
  if (loop?.test) {
    const { phase, loopLabel } = experimentStatus(loop.test.status);
    if (phase === 'finished') return { completed: steps.length, label: loopLabel, rank: 6 };
    return { completed: steps.length - 1, label: loopLabel, rank: phase === 'queued' ? 3 : 2 };
  }
  if (loop?.verdict?.status === 'pass')
    return { completed: steps.length - 1, label: 'Awaiting A/B test', rank: 3 };
  if (loop?.proposal) return { completed: 3, label: 'Awaiting validation', rank: 3 };
  if ((loop?.group?.count ?? 0) >= triggerThreshold)
    return { completed: 1, label: 'Threshold reached', rank: 4 };
  return { completed: 0, label: 'Gathering questions', rank: 5 };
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

export function merchantLoops(groups: TopicGroup[], suggestions: Suggestion[], tests: Experiment[]): Loop[] {
  const loops: Loop[] = recordedAttempts(suggestions, tests, groups).filter(({ proposal, group, test }) => {
    if (proposal.topic === 'demand_gap' || group?.topic === 'demand_gap' || group?.topic === 'none') return false;
    const buyers = proposal.buyerCount ?? group?.count;
    return test || buyers === undefined || buyers >= triggerThreshold;
  });
  const represented = new Set(
    loops.filter((loop) => loop.test?.status !== 'demoted').map((loop) => loop.group?.id),
  );
  for (const group of groups) {
    if (group.topic !== 'none' && group.topic !== 'demand_gap' && !represented.has(group.id))
      loops.push({ id: 'topic:' + group.id, product: group.productId, group });
  }
  return loops.sort(
    (a, b) =>
      loopProgress(a).rank - loopProgress(b).rank ||
      (b.proposal?.createdAt ?? '').localeCompare(a.proposal?.createdAt ?? '') ||
      (b.group?.count ?? 0) - (a.group?.count ?? 0),
  );
}
