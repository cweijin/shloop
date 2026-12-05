import { expect, it } from 'vitest';
import { assignArm } from './assign.js';

it('assigns a stable arm and approximately balances a thousand session ids', () => {
  const a = Array.from({ length: 1000 }, (_, i) => {
    const arm = assignArm('shopper_' + i, 'exp_1');
    expect(assignArm('shopper_' + i, 'exp_1')).toBe(arm);
    return arm;
  }).filter(arm => arm === 'A').length;
  expect(a).toBeGreaterThan(450);
  expect(a).toBeLessThan(550);
});
