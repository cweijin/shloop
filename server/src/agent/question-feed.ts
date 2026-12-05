import { isRealBuyer } from './buyer-source.js';
import type { ModelFailure } from './engines.js';
import type { Message, TagResult } from '../contracts/index.js';

interface Observation { message: Message; tags: TagResult[]; failure?: ModelFailure }
export type QuestionSource = 'all' | 'buyers' | 'tests';

export class QuestionFeed {
  private readonly positions = new Map<string, { allCount: number; buyerCount: number }>();
  private readonly questionsBySource: Record<QuestionSource, Observation[]> = { all: [], buyers: [], tests: [] };

  append(item: Observation) {
    if (this.positions.has(item.message.id)) return;
    this.questionsBySource.all.push(item);
    this.questionsBySource[isRealBuyer(item.message) ? 'buyers' : 'tests'].push(item);
    this.positions.set(item.message.id, { allCount: this.questionsBySource.all.length, buyerCount: this.questionsBySource.buyers.length });
  }

  page(source: QuestionSource, limit: number, after?: string): Observation[] | undefined {
    const cursor = after === undefined ? undefined : this.positions.get(after);
    if (after !== undefined && !cursor) return undefined;
    // Counts at the cursor make even a page from the other source a direct slice.
    let start = 0;
    if (cursor) {
      start = source === 'all' ? cursor.allCount : cursor.buyerCount;
      if (source === 'tests') start = cursor.allCount - cursor.buyerCount;
    }
    return this.questionsBySource[source].slice(start, start + limit).map(({ message, tags, failure }) => ({
      message: { id: message.id, enquiryId: message.enquiryId, customerId: message.customerId,
        productId: message.productId, text: message.text, at: message.at,
        ...(message.experimentId !== undefined && { experimentId: message.experimentId }),
        ...(message.arm !== undefined && { arm: message.arm }) },
      tags: tags.map(tag => ({ ...tag })),
      ...(failure && { failure: { ...failure } }),
    }));
  }
}
