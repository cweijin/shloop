import { Inject, Injectable } from '@nestjs/common';
import { AnalyticsApi, ShopEventStore, StoreApi, type Arm, type Comparison, type DecisionRule,
  type ShopEvent, type TestKind } from '../contracts/index.js';
import { summarize } from './logic/metrics.js';
import { compare } from './logic/compare.js';
import { decide } from './logic/decide.js';
import { buildOverview } from './logic/overview.js';

@Injectable()
export class AnalyticsService implements AnalyticsApi {
  constructor(@Inject(ShopEventStore) private readonly events: ShopEventStore,
    @Inject(StoreApi) private readonly store: StoreApi) {}

  summarize(events: ShopEvent[], arm: Arm) { return summarize(events, arm); }
  compare(events: ShopEvent[], kind: TestKind, targets?: readonly string[]) { return compare(events, kind, targets); }
  decide(comparison: Comparison, rule: DecisionRule) { return decide(comparison, rule); }
  overview() { return buildOverview(this.events.list(), this.store.versions().length); }
}
