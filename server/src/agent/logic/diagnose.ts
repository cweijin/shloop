import type { Diagnosis, Message, Product, Trigger } from '../../contracts/index.js';

export function diagnoseFromTemplate(
  trigger: Trigger,
  messages: Message[],
  product: Product | undefined,
): Diagnosis {
  throw new Error('TODO(brian)');
}
