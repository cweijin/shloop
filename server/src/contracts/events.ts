import type { StoreVersion } from './domain.js';
import type { Message, Proposal, Verdict } from './enquiry.js';
import type { Decision, Evaluation, Experiment } from './experiment.js';

export const EVENTS = {
  questionAsked: 'tracking.question.asked',
  eventsAppended: 'tracking.events.appended',
  proposalValidated: 'agent.proposal.validated',
  proposalNeedsApproval: 'agent.proposal.needs_approval',
  proposalRejected: 'agent.proposal.rejected',
  experimentStarted: 'abtest.experiment.started',
  experimentEvaluated: 'abtest.experiment.evaluated',
  experimentDecided: 'abtest.experiment.decided',
  versionCreated: 'store.version.created',
} as const;
export type EventName = (typeof EVENTS)[keyof typeof EVENTS];
export interface EventPayloads {
  'tracking.question.asked': { message: Message };
  'tracking.events.appended': { count: number; experimentIds: string[] };
  'agent.proposal.validated': { proposal: Proposal; verdict: Verdict };
  'agent.proposal.needs_approval': { proposal: Proposal; verdict: Verdict };
  'agent.proposal.rejected': { proposal: Proposal; verdict: Verdict };
  'abtest.experiment.started': { experiment: Experiment };
  'abtest.experiment.evaluated': Evaluation & { experiment: Experiment };
  'abtest.experiment.decided': { experiment: Experiment; decision: Decision };
  'store.version.created': { version: StoreVersion };
}
export interface LoggedEvent { seq: number; at: string; name: EventName; payload: unknown }
