import { describe, it } from 'vitest';
import { twoProportionTest } from './stats.js';

describe(twoProportionTest.name, () => {
  it.todo('returns p close to one for equal rates');
  it.todo('returns p below 0.01 for 50/100 versus 70/100');
  it.todo('returns p of one when n is zero');
});
