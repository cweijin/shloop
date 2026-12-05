import type { Diagnosis, Proposal, StoreView, Trigger } from '../../contracts/index.js';

export function proposeFromTemplate(
  diagnosis: Diagnosis,
  trigger: Trigger,
  store: StoreView,
  attempt: number,
): Proposal {
  throw new Error('TODO(brian)');
}
