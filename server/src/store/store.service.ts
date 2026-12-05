import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { EventBusService } from '../common/event-bus.service.js';
import { PackService } from '../common/pack.service.js';
import { EVENTS, StoreApi, type Patch, type StoreVersion, type StoreView } from '../contracts/index.js';
import { applyPatches } from './logic/apply-patches.js';
import { newVersion, viewAt } from './logic/versions.js';

@Injectable()
export class StoreService implements StoreApi {
  private readonly history: StoreVersion[] = [];
  private readonly base: StoreView;
  private readonly pack;
  private live: StoreView;

  constructor(@Inject(PackService) packs: PackService, @Inject(EventBusService) private readonly bus: EventBusService) {
    this.pack = packs.load();
    const { store, products, policies } = this.pack;
    this.base = { versionId: 'v0', store, products, policies };
    this.live = this.base;
  }

  snapshot() { return structuredClone(this.live); }
  rules() { return structuredClone(this.pack.rules); }
  versions() { return structuredClone(this.history); }
  preview(patches: Patch[]) { return applyPatches(this.live, patches, 'preview'); }

  apply(patches: Patch[], reason: string) {
    const version = newVersion(this.live.versionId, patches, reason, new Date().toISOString());
    this.live = applyPatches(this.live, patches, version.id);
    this.history.push(version);
    this.bus.emit(EVENTS.versionCreated, { version });
    return structuredClone(version);
  }

  rollback(versionId: string) {
    if (versionId !== this.base.versionId && !this.history.some(v => v.id === versionId)) {
      throw new NotFoundException('Unknown store version');
    }
    this.live = viewAt(this.base, this.history, versionId);
    return this.snapshot();
  }
}
