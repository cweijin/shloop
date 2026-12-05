import { expect, it } from 'vitest';
import type { TagResult } from '../../contracts/index.js';
import { TriggerCounter } from './trigger.js';

const tag = (buyer: string, messageId = buyer): TagResult => ({ productId: 'top', topic: 'product_description_misleading',
  messageId, customerId: buyer, confidence: 1 });

it('counts unique buyers within a product and topic, fires once and supports a new cycle', () => {
  const counter = new TriggerCounter(2);
  expect(counter.add(tag('a'), 'Warm?')).toBeNull();
  expect(counter.add(tag('a', 'followup'))).toBeNull();
  expect(counter.add({ ...tag('b'), topic: 'none' })).toBeNull();
  expect(counter.add({ ...tag('b'), productId: 'socks' })).toBeNull();
  expect(counter.add(tag('b'), 'For winter?')).toMatchObject({ customers: 2, messageIds: ['a', 'b'] });
  expect(counter.add(tag('c'))).toBeNull();
  expect(counter.counts().map(x => [x.productId, x.customers])).toEqual([['top', 3], ['socks', 1]]);
  counter.reset('top', 'product_description_misleading');
  expect(counter.add(tag('d'))).toBeNull();
  expect(counter.add(tag('e'))).toMatchObject({ customers: 2 });
});
