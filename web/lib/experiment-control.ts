import { api } from './api';

export async function frozenControl(experimentId?: string, baseVersion?: string) {
  if (experimentId) {
    const test = await api.experiment(experimentId);
    if (test?.controlProducts && (!baseVersion || test.controlVersionId === baseVersion)) return test.controlProducts;
  }
  return baseVersion ? (await api.versionSnapshot(baseVersion))?.products : undefined;
}
