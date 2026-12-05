import { createHash } from 'node:crypto';
import type { ProductId, TagResult, Topic, TopicCount, Trigger } from '../../contracts/index.js';

export const issueKey = (productId: ProductId | null, topic: Topic) => JSON.stringify([productId, topic]);

interface Bucket {
  productId: ProductId | null;
  topic: Topic;
  customers: Set<string>;
  examples: Map<string, string>;
  fired: boolean;
}

export class TriggerCounter {
  private readonly groups = new Map<string, Bucket>();

  constructor(private readonly threshold: number) {
    if (!Number.isSafeInteger(threshold) || threshold < 1) throw new Error('SHLOOP_THRESHOLD must be a positive integer');
  }

  add(tag: TagResult, text = ''): Trigger | null {
    if (tag.topic === 'none') return null;
    const key = issueKey(tag.productId, tag.topic);
    const row = this.groups.get(key) ?? { productId: tag.productId, topic: tag.topic,
      customers: new Set<string>(), examples: new Map<string, string>(), fired: false };
    this.groups.set(key, row);
    const fresh = !row.customers.has(tag.customerId);
    row.customers.add(tag.customerId);
    if (fresh && row.examples.size < Math.max(this.threshold, 12)) row.examples.set(tag.messageId, text);
    if (row.fired || row.customers.size < this.threshold) return null;
    row.fired = true;
    const id = createHash('sha256').update(JSON.stringify([key, tag.messageId])).digest('hex').slice(0, 20);
    return { id: 'trigger_' + id, productId: tag.productId, topic: tag.topic,
      customers: row.customers.size, messageIds: [...row.examples.keys()] };
  }

  counts(): TopicCount[] {
    return [...this.groups.values()].map(row => ({ productId: row.productId, topic: row.topic,
      customers: row.customers.size, examples: [...row.examples.values()].filter(Boolean).slice(0, 3) }))
      .sort((a, b) => b.customers - a.customers || issueKey(a.productId, a.topic).localeCompare(issueKey(b.productId, b.topic)));
  }

  reset(productId: ProductId | null, topic: Topic): void {
    this.groups.delete(issueKey(productId, topic));
  }
}
