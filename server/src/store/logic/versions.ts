import type { Patch, StoreVersion, StoreView } from '../../contracts/index.js';

export function newVersion(parentId: string | null, patches: Patch[], reason: string, now: string): StoreVersion {
  throw new Error('TODO(wing-yi)');
}

export function viewAt(base: StoreView, versions: StoreVersion[], versionId: string): StoreView {
  throw new Error('TODO(wing-yi)');
}
