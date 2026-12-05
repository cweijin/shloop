import type { ProductId, TagResult, Topic, TopicCount, Trigger } from '../../contracts/index.js';

export class TriggerCounter {
  constructor(private readonly threshold: number) {}

  add(tag: TagResult): Trigger | null {
    throw new Error('TODO(brian)');
  }

  counts(): TopicCount[] {
    throw new Error('TODO(brian)');
  }

  reset(productId: ProductId | null, topic: Topic): void {
    throw new Error('TODO(brian)');
  }
}
