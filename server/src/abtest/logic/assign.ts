import { createHash } from 'node:crypto';
import type { Arm } from '../../contracts/index.js';

export function fnv1a(key: string): number {
  let hash = 0x811c9dc5;
  for (const byte of Buffer.from(key)) hash = Math.imul(hash ^ byte, 0x01000193);
  return hash >>> 0;
}

function draw(...parts: string[]): number {
  return createHash('sha256').update(JSON.stringify(parts)).digest().readUInt32BE(0);
}

export function experimentIndex(shopperId: string, count: number): number {
  return draw('experiment', shopperId) % count;
}

export function assignArm(sessionId: string, experimentId: string): Arm {
  return draw('arm', experimentId, sessionId) % 2 === 0 ? 'A' : 'B';
}
