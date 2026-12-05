import { describe, expect, it } from 'vitest';
import { exactMcNemar, normalUpperTail, twoProportionTest } from './stats.js';

describe(twoProportionTest.name, () => {
  it.each([
    [1, 2, 100, 0.5607487446873292], [10, 20, 1000, 0.0658283183751906],
    [20, 40, 2000, 0.0092796926476045], [40, 5, 300, 5.799030359763577e-8],
    [50, 70, 100, 0.003892417122778627], [40, 40, 300, 1],
  ])('compares %i vs %i successes at n=%i', (a, b, n, expected) => {
    expect(twoProportionTest(a, n, b, n).pValue / expected).toBeCloseTo(1, 12);
  });
  it('returns a neutral result for empty arms or equal constant rates', () => {
    expect(twoProportionTest(0, 0, 3, 5)).toEqual({ z: 0, pValue: 1 });
    expect(twoProportionTest(5, 5, 5, 5)).toEqual({ z: 0, pValue: 1 });
  });
  it('preserves the one-sided normal tail beyond eight standard errors', () => {
    expect(normalUpperTail(9) / 1.12858840595384e-19).toBeCloseTo(1, 12);
  });
});
describe(exactMcNemar.name, () => {
  it.each([[0, 0, 1], [0, 11, 0.0009765625], [2, 0, 0.5], [4, 1, 0.375], [1000, 1000, 1]])(
    'tests %i vs %i discordant pairs', (a, b, p) => expect(exactMcNemar(a, b)).toBeCloseTo(p, 14));
  it('handles a balanced large sample without underflow', () => {
    expect(exactMcNemar(990, 1010)).toBeGreaterThan(0.65);
    expect(exactMcNemar(990, 1010)).toBeLessThan(0.70);
  });
});
