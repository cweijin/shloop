import type { Arm } from '../contracts/index.js';
import { assignArm, experimentIndex } from './logic/assign.js';

interface Assignment { experimentId: string; arm: Arm }
export interface Arrival { buyerId: string; pairId?: string; productId?: string }
export interface AssignedBuyer { buyerId: string; firstOfPair?: string; assignment: Assignment }

export class Assignments {
  private readonly buyers = new Map<string, Assignment>();
  private readonly pairs = new Map<string, Assignment>();

  restore({ buyerId, firstOfPair, assignment }: AssignedBuyer) {
    this.buyers.set(buyerId, assignment);
    if (firstOfPair) this.pairs.set(firstOfPair, assignment);
  }

  private choose({ buyerId, pairId, productId }: Arrival, audiences: Map<string, Set<string>>): AssignedBuyer | null {
    const twin = pairId && this.pairs.get(pairId);
    if (twin) {
      return { buyerId, assignment: { experimentId: twin.experimentId, arm: twin.arm === 'A' ? 'B' : 'A' } };
    }
    const candidates = [...audiences].filter(([, products]) => !productId || products.has('*') || products.has(productId));
    if (!candidates.length) return null;
    const key = pairId ?? buyerId;
    const [experimentId] = candidates[experimentIndex(key, candidates.length)];
    return { buyerId, firstOfPair: pairId, assignment: { experimentId, arm: assignArm(key, experimentId) } };
  }

  assignMany(arrivals: Arrival[], audiences: Map<string, Set<string>>, persist: (buyers: AssignedBuyer[]) => void) {
    const changes: AssignedBuyer[] = [];
    const results = arrivals.map(arrival => {
      const previous = this.buyers.get(arrival.buyerId);
      if (previous) return previous;
      const buyer = this.choose(arrival, audiences);
      if (!buyer) return null;
      changes.push(buyer);
      this.restore(buyer);
      return buyer.assignment;
    });
    if (changes.length) {
      try { persist(changes); }
      catch (error) {
        for (const { buyerId, firstOfPair } of changes) {
          this.buyers.delete(buyerId);
          if (firstOfPair) this.pairs.delete(firstOfPair);
        }
        throw error;
      }
    }
    return results;
  }

  assign(arrival: Arrival, audiences: Map<string, Set<string>>) {
    return this.assignMany([arrival], audiences, () => {})[0];
  }

  release(experimentId: string) {
    for (const entries of [this.buyers, this.pairs]) {
      for (const [key, assignment] of entries) if (assignment.experimentId === experimentId) entries.delete(key);
    }
  }
}
