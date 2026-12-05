import type { Overview } from './analytics.js';
import type { DecisionRule, Patch, Rules, StoreVersion, StoreView } from './domain.js';
import type { Arm, ArmMetrics, Comparison, Decision, ShopEvent, ShopEventInput, ShopEventType, TestKind } from './experiment.js';

export abstract class StoreApi {
  abstract snapshot(): StoreView;                               // the live store
  snapshotAt?(versionId: string): StoreView;
  abstract preview(patches: Patch[]): StoreView;                // live + patches, nothing saved (arm B)
  abstract apply(patches: Patch[], reason: string): StoreVersion;
  abstract versions(): StoreVersion[];
  abstract rollback(versionId: string): StoreView;
  abstract rules(): Rules;
}
export abstract class AnalyticsApi {
  abstract summarize(events: ShopEvent[], arm: Arm): ArmMetrics;
  abstract compare(events: ShopEvent[], kind: TestKind, targets?: readonly string[]): Comparison;
  abstract decide(comparison: Comparison, rule: DecisionRule): Decision;
  abstract overview(): Overview;
}
export abstract class ShopEventStore {
  abstract append(events: ShopEventInput[]): { accepted: ShopEvent[]; rejected: { index: number; error: string }[] };
  abstract list(filter?: { experimentId?: string; type?: ShopEventType; limit?: number }): ShopEvent[];
}
