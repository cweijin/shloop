import type { ProductId } from './domain.js';
import type { Proposal } from './enquiry.js';

export type Arm = 'A' | 'B';                       // A = live store, B = live store + the proposal's patches
export const SHOP_EVENT_TYPES = ['view', 'click', 'ask', 'add_to_cart', 'buy', 'leave'] as const;
export type ShopEventType = (typeof SHOP_EVENT_TYPES)[number];
export interface ShopEvent {
  id: string; sessionId: string; experimentId: string | null; arm: Arm | null; type: ShopEventType;
  simulated?: boolean;                             // simulator-generated visit, including its unassigned baseline
  pairId?: string;                                 // matching key when a shopper has a twin in the other arm
  productId: ProductId | null; value: number;     // RM, > 0 only for buy
  text?: string;                                   // ask: the question
  reason?: string;                                 // leave: why
  at: string;
}
// Older tracking journals identify generated shoppers by the simulator's seed and visit index.
export function isSimulatorSession(sessionId: string): boolean {
  return /^sim_(?:neg_)?\d+_\d+(?:_(?:left|right))?$/.test(sessionId);
}
export function isTestTraffic(event: Pick<ShopEvent, 'sessionId' | 'experimentId' | 'arm' | 'simulated'>): boolean {
  return event.experimentId != null || event.arm != null || event.simulated === true || isSimulatorSession(event.sessionId);
}
export type ShopEventInput = Omit<ShopEvent, 'id' | 'at'> & { at?: string };
export type TestKind = 'clarity' | 'conversion';   // clarity: fewer shoppers ask · conversion: more shoppers buy
export const EXPERIMENT_STATUSES = ['queued', 'running', 'evaluating', 'promoted', 'demoted', 'held', 'model_failed'] as const;
export type ExperimentStatus = typeof EXPERIMENT_STATUSES[number];
export const EVALUATION_LOOKS = 2;
export interface ArmMetrics { arm: Arm; sessions: number; buyers: number; askers: number; cvr: number; questionRate: number; revenue: number }
export interface MetricEvidence {
  a: number; b: number;
  pValue: number | null;
}
export interface PrimaryEvidence extends MetricEvidence {
  method: 'two_proportion_z' | 'exact_mcnemar';
  pairs: number;
  relativeChange: number | null;
}
export interface GuardrailEvidence extends MetricEvidence {
  metric: 'cvr' | 'questionRate' | 'revenuePerSession';
  allowance: number;
  differencePValue?: number | null; // two-sided difference from zero; pValue tests one-sided harm beyond the allowance
}
export interface Comparison {
  kind: TestKind; metric: 'cvr' | 'questionRate'; a: ArmMetrics; b: ArmMetrics; lift: number; pValue: number;
  primary?: PrimaryEvidence; guardrails?: GuardrailEvidence[]; // optional for existing saved comparisons
}
export type DecisionOutcome = 'promote' | 'demote' | 'hold';
export interface Decision { outcome: DecisionOutcome; reasons: string[] }
export interface Evaluation {
  look: number; alpha: number; comparison: Comparison; decision: Decision; final: boolean;
}
export interface Experiment {
  id: string; proposal: Proposal; kind: TestKind; controlVersionId: string; status: ExperimentStatus;
  target: number;                                  // finished shoppers needed per arm
  finished: { A: number; B: number };              // a shopper is finished after `buy` or `leave`
  comparison: Comparison | null; decision: Decision | null; startedAt: string; finishedAt: string | null;
  evaluations?: Evaluation[];
  judging?: { astra: number; keywords: number; failures: number };
  modelFailure?: { status: 'model_failed'; stage: 'page_judgment'; errorClass: string };
}
