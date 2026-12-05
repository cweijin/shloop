import type { Patch, TestKind } from '../../contracts/index.js';

const conversionPatches = new Set<string>(['add_bundle', 'update_bundle_components', 'add_option_group']);

export function testKind(patches: Patch[]): TestKind {
  return patches.some(patch => conversionPatches.has(patch.type)) ? 'conversion' : 'clarity';
}
