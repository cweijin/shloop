import { randomUUID } from 'node:crypto';
import { fixtures } from './fixture-data.js';
import type { Patch, StoreVersion } from './domain.js';
import type { Arm, ShopEvent, TestKind } from './experiment.js';
import { AnalyticsApi, StoreApi } from './services.js';

export class FakeStoreApi extends StoreApi {
  snapshot() { return structuredClone(fixtures.view); }
  rules() { return structuredClone(fixtures.rules); }
  preview(_patches: Patch[]) { return { ...this.snapshot(), versionId: 'preview' }; }
  apply(patches: Patch[], reason: string): StoreVersion {
    return { id: 'v_' + randomUUID().replaceAll('-', '_'), parentId: fixtures.view.versionId,
      patches: structuredClone(patches), reason, createdAt: new Date().toISOString() };
  }
  versions(): StoreVersion[] { return []; }
  rollback(_versionId: string) { return this.snapshot(); }
}

export class FakeAnalyticsApi extends AnalyticsApi {
  summarize(_events: ShopEvent[], arm: Arm) {
    return structuredClone(arm === 'A' ? fixtures.comparison.a : fixtures.comparison.b);
  }
  compare(_events: ShopEvent[], _kind: TestKind) { return structuredClone(fixtures.comparison); }
  decide() { return { outcome: 'hold' as const, reasons: ['fake'] }; }
  overview() { return structuredClone(fixtures.overview); }
}
