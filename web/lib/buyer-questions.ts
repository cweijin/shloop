import type { Message as AgentMessage, TagResult } from '@contracts/index';
import type { Message, TopicGroup } from './types';

export type Observation = { message: AgentMessage; tags: TagResult[] };

export function questionGroups(observations: Observation[]): TopicGroup[] {
  const groups = new Map<string, { productId: string; topic: string; messages: Map<string, Message> }>();
  for (const { message, tags } of observations) {
    const contexts = tags.length ? tags : [{ productId: message.productId, topic: 'none' }];
    for (const tag of contexts) {
      const productId = tag.productId ?? 'store';
      const key = productId + '-' + tag.topic;
      const group = groups.get(key) ?? { productId, topic: tag.topic, messages: new Map<string, Message>() };
      group.messages.set(message.id, { ...message, productId });
      groups.set(key, group);
    }
  }
  return Array.from(groups, ([id, group]) => {
    const messages = [...group.messages.values()];
    return {
      id,
      productId: group.productId,
      topic: group.topic,
      messages,
      messageIds: [...group.messages.keys()],
      count: new Set(messages.map((m) => m.customerId)).size,
    };
  });
}

type Question = { id: string; text: string; at?: string; groups: TopicGroup[] };

export function questionList(groups: TopicGroup[]) {
  const result = new Map<string, Question>();
  for (const group of groups) {
    const messages =
      group.messages ??
      (group.examples ?? []).map((text, index) => ({
        id: group.id + ':example:' + index,
        text,
        at: undefined,
      }));
    for (const { id, text, at } of messages) {
      const row = result.get(id);
      if (row) row.groups.push(group);
      else result.set(id, { id, text, at, groups: [group] });
    }
  }
  return [...result.values()].sort((a, b) => (b.at ? Date.parse(b.at) : 0) - (a.at ? Date.parse(a.at) : 0));
}
