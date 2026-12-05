import type { Arm } from '../../contracts/index.js';

export function fnv1a(key: string): number {
  let hash = 0x811c9dc5;
  for (const byte of Buffer.from(key)) hash = Math.imul(hash ^ byte, 0x01000193);
  return hash >>> 0;
}

export function assignArm(sessionId: string, experimentId: string): Arm {
  return fnv1a(experimentId + ':' + sessionId) % 2 === 0 ? 'A' : 'B';
}
