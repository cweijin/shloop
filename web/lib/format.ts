import type { Experiment, Product, Proposal, Suggestion, TopicGroup } from './types';
const money = new Intl.NumberFormat('en-MY', {
  style: 'currency',
  currency: 'MYR',
  currencyDisplay: 'narrowSymbol',
});
export const rm = (v: number) => money.format(v).replace(/\s/g, '');
export const percent = (v: number) => (v * 100).toFixed(1) + '%';
export const date = (value: string, withTime = false) =>
  new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    timeZone: 'Asia/Kuala_Lumpur',
    ...(withTime ? { hour: '2-digit', minute: '2-digit', hour12: false } : {}),
  }).format(new Date(value));
export const topics: Record<string, string> = {
  product_description_misleading: 'Description is unclear',
  product_name_misleading: 'Name is unclear',
  bundle_swap: 'Wants to swap an item in the bundle',
  bundle_offer: 'Wants a bundle deal',
  policy_misleading: 'Policy is unclear',
  demand_gap: 'Asked for something you don’t sell',
  none: 'Other questions',
};
export const topicName = (topic: string) => topics[topic] || topic.replaceAll('_', ' ');
export const productName = (products: Product[], id: string) =>
  products.find((p) => p.id === id)?.name || (id === 'store' ? 'Store-wide questions' : id);
export const productId = (p: Proposal) =>
  p.productId || p.patches[0]?.target.replace(/^product:/, '') || 'store';
export const itemKind = (p?: Product) =>
  !p ? 'Whole store' : p.components?.length ? 'Bundle' : 'Single item';
export const questions = (groups: TopicGroup[]) =>
  groups.reduce((n, g) => n + (g.messageIds?.length ?? g.examples?.length ?? 0), 0);
export function buyers(groups: TopicGroup[]) {
  if (groups.every((g) => g.messages && g.messages.length === g.messageIds?.length))
    return new Set(groups.flatMap((g) => g.messages || []).map((m) => m.customerId)).size;
  return groups.length === 1 ? groups[0].count : null;
}
export const productUrl = (id: string) => '/products/' + encodeURIComponent(id);
export function questionUrl(id: string, topic?: string, item?: string) {
  const params = new URLSearchParams();
  if (topic) params.set('topic', topic);
  if (item) params.set('item', item);
  return '/enquiries/' + encodeURIComponent(id) + (params.size ? '?' + params.toString() : '');
}
export const statusLabels = {
  running: 'Running',
  promoted: 'Version B won · now live',
  demoted: 'Version A kept · B sold less',
  held: 'No clear winner · A kept',
};

export function suggestionLabel(suggestion: Suggestion, test?: Experiment) {
  if (suggestion.verdict?.status === 'fail') return 'Blocked by rules';
  if (test) return statusLabels[test.status];
  if (suggestion.proposal.topic === 'demand_gap') return 'Buyer request';
  return suggestion.verdict?.status === 'pass' ? 'Validated · awaiting test' : 'Awaiting validation';
}
