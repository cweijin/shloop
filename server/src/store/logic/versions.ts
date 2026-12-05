import { randomUUID } from 'node:crypto';
import type { Patch, StoreVersion, StoreView } from '../../contracts/index.js';
import { applyPatches } from './apply-patches.js';

export function newVersion(
  parentId: string | null,
  patches: Patch[],
  reason: string,
  now: string,
): StoreVersion {
  return {
    id: 'v_' + randomUUID().replaceAll('-', '_'),
    parentId,
    patches: structuredClone(patches),
    reason,
    createdAt: now,
  };
}

export function viewAt(base: StoreView, versions: StoreVersion[], versionId: string): StoreView {
  // After rollback, a newly promoted version descends from the restored version.
  const records = new Map(versions.map((version) => [version.id, version]));
  const lineage: StoreVersion[] = [];
  const seen = new Set<string>();
  let id = versionId;
  while (id !== base.versionId) {
    const version = records.get(id);
    if (!version || seen.has(id)) throw new Error('Invalid store version history at ' + id);
    seen.add(id);
    lineage.push(version);
    id = version.parentId ?? base.versionId;
  }
  return applyPatches(
    base,
    lineage.reverse().flatMap((version) => version.patches),
    versionId,
  );
}
