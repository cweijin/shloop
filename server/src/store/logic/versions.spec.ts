import { describe, it } from 'vitest';
import { newVersion, viewAt } from './versions.js';

describe(newVersion.name, () => {
  it.todo('links the parent version');
});

describe(viewAt.name, () => {
  it.todo('replays patches through the requested version');
  it.todo('returns base for v0 with empty history');
});
