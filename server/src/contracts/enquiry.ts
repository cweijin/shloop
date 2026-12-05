import type { Patch, ProductId } from './domain.js';
import type { Arm } from './experiment.js';

export const TOPICS = ['product_description_misleading', 'product_name_misleading', 'bundle_swap',
  'bundle_offer', 'policy_misleading', 'none'] as const;
export type Topic = (typeof TOPICS)[number];
export interface Message {
  id: string; enquiryId: string; customerId: string; productId: ProductId | null; text: string; at: string;
  experimentId?: string | null; arm?: Arm | null;
}
export interface TagResult { messageId: string; customerId: string; productId: ProductId | null; topic: Topic; confidence: number }
export interface TopicCount { productId: ProductId | null; topic: Topic; customers: number; examples: string[] }
export interface Trigger { id: string; productId: ProductId | null; topic: Topic; customers: number; messageIds: string[] }
export interface Diagnosis { id: string; triggerId: string; rootCause: string; evidence: { messageId: string; quote: string }[] }
export interface Proposal {
  id: string; trigger: Trigger; diagnosis: Diagnosis; hypothesis: string; patches: Patch[];
  attempt: number; createdAt: string;     // attempt 2+ means an earlier fix for this (product, topic) lost
}
export type VerdictStatus = 'pass' | 'fail' | 'needs_approval';
export interface Verdict { proposalId: string; status: VerdictStatus; violations: string[] }
