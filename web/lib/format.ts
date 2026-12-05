import type { Experiment, Product, Proposal, Suggestion, TopicGroup } from './types';
import { experimentStatus } from './experiment-status';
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
  bundle_swap: 'Wants a new option (colour, size)',
  option_add: 'Wants a new option (colour, size)',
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
export function questions(groups: TopicGroup[]) {
  const messageIds = new Set<string>();
  let examples = 0;
  for (const group of groups) {
    const ids = group.messageIds ?? group.messages?.map((message) => message.id);
    if (ids) {
      for (const id of ids) messageIds.add(id);
    } else {
      examples += group.examples?.length ?? 0;
    }
  }
  return messageIds.size + examples;
}
export function buyers(groups: TopicGroup[]) {
  if (groups.every((g) => g.messages && g.messages.length === g.messageIds?.length))
    return new Set(groups.flatMap((g) => g.messages || []).map((m) => m.customerId)).size;
  return groups.length === 1 ? groups[0].count : null;
}
export function counted(value: number, noun: string) {
  return value + ' ' + noun + (value === 1 ? '' : 's');
}
export function buyerQuestionSummary(groups: TopicGroup[]) {
  const distinct = buyers(groups);
  const total = counted(questions(groups), groups.some(g => g.examples) ? 'example' : 'question');
  return distinct === null ? total : total + ' · ' + counted(distinct, 'buyer');
}
export const productUrl = (id: string) => '/products/' + encodeURIComponent(id);
export function questionUrl(id: string, topic?: string, item?: string) {
  const params = new URLSearchParams();
  if (topic) params.set('topic', topic);
  if (item) params.set('item', item);
  return '/enquiries/' + encodeURIComponent(id) + (params.size ? '?' + params.toString() : '');
}
export function suggestionLabel(suggestion: Suggestion, test?: Experiment) {
  if (suggestion.verdict?.status === 'fail') return 'Blocked by rules';
  if (test) return experimentStatus(test.status).label;
  if (suggestion.proposal.topic === 'demand_gap') return 'Buyer request';
  return suggestion.verdict?.status === 'pass' ? 'Validated · awaiting test' : 'Awaiting validation';
}

export function suggestionTitle(p: Proposal) {
  if (p.title) return p.title;
  if (p.change && p.change.length <= 100) return p.change;
  const patch = p.patches[0];
  if (!patch) return p.topic === 'demand_gap' ? 'Review a buyer request' : p.hypothesis;
  switch (patch.type) {
    case 'add_bundle': return 'Offer ' + String(patch.payload.name ?? 'a new bundle');
    case 'add_option_group': return 'Add a choice of ' + String(patch.payload.label ?? patch.payload.name ?? 'options');
    case 'add_faq': return 'Add a frequently asked question';
    case 'update_content': return patch.payload.field === 'name' || patch.payload.title
      ? 'Clarify the product name' : 'Clarify the product description';
  }
}
