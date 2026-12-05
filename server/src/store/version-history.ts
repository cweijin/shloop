import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import type { StoreVersion, StoreView } from '../contracts/index.js';
import { viewAt } from './logic/versions.js';

export class VersionHistory {
  private readonly file: string;

  constructor(storeId: string) {
    const state = process.env.SHLOOP_STATE_DIR ?? resolve(import.meta.dirname, '../../../state');
    const pack = process.env.SHLOOP_PACK || 'winter';
    this.file = join(state, 'store', encodeURIComponent(storeId), encodeURIComponent(pack) + '.json');
  }

  load(base: StoreView): { versions: StoreVersion[]; live: StoreView } {
    if (!existsSync(this.file)) return { versions: [], live: base };
    const saved = JSON.parse(readFileSync(this.file, 'utf8'));
    if (saved?.format !== 1 || !Array.isArray(saved.versions) || typeof saved.liveVersionId !== 'string') {
      throw new Error('Invalid saved store history');
    }
    const seen = new Set([base.versionId]);
    for (const version of saved.versions) {
      if (!version || typeof version.id !== 'string' || seen.has(version.id) || !seen.has(version.parentId) ||
          !Array.isArray(version.patches) || typeof version.reason !== 'string') throw new Error('Invalid saved store version');
      seen.add(version.id);
    }
    return { versions: saved.versions, live: viewAt(base, saved.versions, saved.liveVersionId) };
  }

  save(versions: StoreVersion[], liveVersionId: string) {
    mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
    const tmp = this.file + '.' + randomUUID() + '.tmp';
    const fd = openSync(tmp, 'wx', 0o600);
    try {
      try {
        writeFileSync(fd, JSON.stringify({ format: 1, liveVersionId, versions }));
        fsyncSync(fd);
      } finally { closeSync(fd); }
      renameSync(tmp, this.file);
    } finally { rmSync(tmp, { force: true }); }
  }
}
