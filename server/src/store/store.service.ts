import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { EventBusService } from '../common/event-bus.service.js';
import { PackService } from '../common/pack.service.js';
import { EVENTS, StoreApi, type Patch, type StoreVersion, type StoreView } from '../contracts/index.js';
import { applyPatches } from './logic/apply-patches.js';
import { newVersion, viewAt } from './logic/versions.js';
import { VersionHistory } from './version-history.js';

@Injectable()
export class StoreService implements StoreApi {
  private history: StoreVersion[];
  private readonly saved: VersionHistory;
  private readonly base: StoreView;
  private readonly pack;
  private live: StoreView;

  constructor(@Inject(PackService) packs: PackService, @Inject(EventBusService) private readonly bus: EventBusService) {
    this.pack = packs.load();
    const { store, products, policies } = this.pack;
    this.base = { versionId: 'v0', store, products, policies };
    this.saved = new VersionHistory(store.id);
    const restored = this.saved.load(this.base);
    this.live = restored.live;
    this.history = restored.versions;
  }

  snapshot() { return structuredClone(this.live); }
  snapshotAt(versionId: string) {
    if (versionId !== this.base.versionId && !this.history.some(v => v.id === versionId)) throw new NotFoundException('Unknown store version');
    return viewAt(this.base, this.history, versionId);
  }
  rules() { return structuredClone(this.pack.rules); }
  versions() { return structuredClone(this.history); }
  preview(patches: Patch[]) { return applyPatches(this.live, patches, 'preview'); }

  apply(patches: Patch[], reason: string) {
    const version = newVersion(this.live.versionId, patches, reason, new Date().toISOString());
    const live = applyPatches(this.live, patches, version.id);
    const history = [...this.history, version];
    this.saved.save(history, live.versionId);
    this.live = live;
    this.history = history;
    this.bus.emit(EVENTS.versionCreated, { version });
    return structuredClone(version);
  }

  rollback(versionId: string) {
    const live = this.snapshotAt(versionId);
    this.saved.save(this.history, live.versionId);
    this.live = live;
    return this.snapshot();
  }
}
