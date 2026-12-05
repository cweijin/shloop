import type { Arm } from '../contracts/index.js';
import { assignArm, experimentIndex } from './logic/assign.js';

interface Assignment { experimentId: string; arm: Arm }
export interface Arrival { buyerId: string; pairId?: string; productId?: string }

export class Assignments {
  private readonly buyers = new Map<string, Assignment>();
  private readonly pairs = new Map<string, Assignment>();

  assign({ buyerId, pairId, productId }: Arrival, audiences: Map<string, Set<string>>): Assignment | null {
    const previous = this.buyers.get(buyerId);
    if (previous) return previous;
    const twin = pairId && this.pairs.get(pairId);
    let assignment: Assignment;
    if (twin) {
      assignment = { experimentId: twin.experimentId, arm: twin.arm === 'A' ? 'B' : 'A' };
    } else {
      const candidates = [...audiences].filter(([, products]) => !productId || products.has('*') || products.has(productId));
      if (!candidates.length) return null;
      const key = pairId ?? buyerId;
      const [experimentId] = candidates[experimentIndex(key, candidates.length)];
      assignment = { experimentId, arm: assignArm(key, experimentId) };
      if (pairId) this.pairs.set(pairId, assignment);
    }
    this.buyers.set(buyerId, assignment);
    return assignment;
  }

  release(experimentId: string) {
    for (const entries of [this.buyers, this.pairs]) {
      for (const [key, assignment] of entries) if (assignment.experimentId === experimentId) entries.delete(key);
    }
  }
}
