import type { ExperimentStatus, Experiment as Trial, PrimaryEvidence } from '@contracts/index';

export type OptionGroup = { name: string; options: string[] };
export type Product = {
  id: string;
  name: string;
  category: string;
  base_price: number;
  page: {
    title: string;
    description: string;
    option_groups: OptionGroup[];
    faq: { question: string; answer: string }[];
  };
  components?: string[];
};
export type StoreView = { versionId: string; store: { name: string }; products: Product[]; policies: unknown };
export type Patch = {
  id: string;
  type: 'update_content' | 'add_faq' | 'add_option_group' | 'add_bundle';
  target: string;
  payload: Record<string, unknown>;
  sourceRefs: string[];
};
export type StoreVersion = {
  experimentId?: string;
  id: string;
  parentId: string | null;
  createdAt: string;
  patches: Patch[];
  reason: string;
};
export type Message = {
  id: string;
  enquiryId: string;
  customerId: string;
  productId: string;
  text: string;
  at: string;
  requestedItem?: string;
};
export type TopicGroup = {
  id: string;
  productId: string;
  topic: string;
  count: number;
  messageIds?: string[];
  examples?: string[];
  messages?: Message[];
};
export type Proposal = {
  id: string;
  triggerId: string;
  topic?: string;
  hypothesis: string;
  patches: Patch[];
  createdAt: string;
  productId?: string;
  title?: string;
  buyerCount?: number;
  rootCause?: string;
  attempt?: number;
  change?: string;
  evidence?: string[];
};
export type Verdict = { proposalId: string; status: 'pass' | 'fail' | 'needs_approval'; violations: string[] };
export type Suggestion = { proposal: Proposal; verdict?: Verdict };
export type ArmMetrics = {
  arm: 'A' | 'B';
  sessions: number;
  buyers: number;
  asks: number;
  cvr: number;
  questionRate: number;
  revenue: number;
};
export type Comparison = {
  primary?: PrimaryEvidence;
  a: ArmMetrics;
  b: ArmMetrics;
  metric: string;
  lift: number | null;
  pValue: number | null;
};
export type Experiment = {
  id: string;
  proposal: Proposal;
  controlVersionId: string;
  status: ExperimentStatus | 'awaiting_outcome';
  buyersPerArm: { A: number; B: number } | null;
  finished?: { A: number; B: number };
  result: Comparison | null;
  decision: { outcome: 'promote' | 'demote' | 'hold'; reasons: string[] } | null;
  startedAt?: string;
  finishedAt?: string | null;
  recordedAt?: string;
  savedLook?: number;
  targetPerArm?: number;
  variants?: { A: string[]; B: string[] };
  controlProducts?: Product[];
  evaluations?: Pick<NonNullable<Trial['evaluations']>[number], 'look' | 'alpha' | 'final'>[];
  modelFailure?: Trial['modelFailure'];
};
export type { ShopEvent } from '@contracts/index';
export type Overview = {
  previousVisits?: number;
  previous?: { revenue: number; orders: number; cvr?: number; ctr?: number };
  testOrders?: number;
  testRevenue?: number;
  recordedPeriod?: { start: string; end: string };
  revenue: number;
  cvr?: number;
  orders?: number;
  ctr?: number;
  monthlySales?: { start: string; end: string; value: number }[];
  dailyRevenue?: { date: string; value: number }[];
  changes?: Partial<Record<'revenue' | 'orders' | 'cvr' | 'ctr', number>>;
  demand?: { name: string; count: number }[];
};
