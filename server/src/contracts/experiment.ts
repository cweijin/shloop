import type { ProductId } from './domain.js';
import type { Proposal } from './enquiry.js';

export type Arm = 'A' | 'B';                       // A = live store, B = live store + the proposal's patches
export const SHOP_EVENT_TYPES = ['view', 'click', 'ask', 'add_to_cart', 'buy', 'leave'] as const;
export type ShopEventType = (typeof SHOP_EVENT_TYPES)[number];
export interface ShopEvent {
  id: string; sessionId: string; experimentId: string | null; arm: Arm | null; type: ShopEventType;
  productId: ProductId | null; value: number;     // RM, > 0 only for buy
  text?: string;                                   // ask: the question
  reason?: string;                                 // leave: why
  at: string;
}
export type ShopEventInput = Omit<ShopEvent, 'id' | 'at'> & { at?: string };
export type TestKind = 'clarity' | 'conversion';   // clarity: fewer shoppers ask · conversion: more shoppers buy
export type ExperimentStatus = 'running' | 'promoted' | 'demoted' | 'held';
export interface ArmMetrics { arm: Arm; sessions: number; buyers: number; askers: number; cvr: number; questionRate: number; revenue: number }
export interface Comparison { kind: TestKind; metric: 'cvr' | 'questionRate'; a: ArmMetrics; b: ArmMetrics; lift: number; pValue: number }
export type DecisionOutcome = 'promote' | 'demote' | 'hold';
export interface Decision { outcome: DecisionOutcome; reasons: string[] }
export interface Experiment {
  id: string; proposal: Proposal; kind: TestKind; controlVersionId: string; status: ExperimentStatus;
  target: number;                                  // finished shoppers needed per arm
  finished: { A: number; B: number };              // a shopper is finished after `buy` or `leave`
  comparison: Comparison | null; decision: Decision | null; startedAt: string; finishedAt: string | null;
}
