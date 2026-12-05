import { expect, it } from 'vitest';
import { Assignments } from './assignments.js';

it('balances unpaired buyers within each of two eligible experiments', () => {
  const audiences = new Map(['exp_001', 'exp_002'].map(id => [id, new Set(['hat'])]));
  const counts = new Map([...audiences.keys()].map(id => [id, { A: 0, B: 0 }]));
  const assignments = new Assignments();
  for (let i = 0; i < 1000; i++) {
    const arrival = { buyerId: 'buyer_' + i, productId: 'hat' };
    const assignment = assignments.assign(arrival, audiences)!;
    expect(assignments.assign(arrival, audiences)).toEqual(assignment);
    counts.get(assignment.experimentId)![assignment.arm]++;
  }
  for (const { A, B } of counts.values()) {
    expect(A + B).toBeGreaterThan(450);
    expect(A + B).toBeLessThan(550);
    expect(A / (A + B)).toBeGreaterThan(0.45);
    expect(A / (A + B)).toBeLessThan(0.55);
  }
});
