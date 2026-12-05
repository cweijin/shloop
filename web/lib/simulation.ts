export type SimulationStatus =
  | { phase: 'idle' }
  | { phase: 'running' | 'complete'; detail: string; startedAt?: string }
  | { phase: 'failed'; detail: string };

export const replayTopic = 'B02-bundle_swap';
export const replayProposal = 'legs-socks';
const replayKey = 'shloop:simulation:replay';
const frameMs = 1600;
export const proposalFrame = 7;
export const validationFrame = 8;
export const testFrame = 9;
export const lastFrame = 10;

// A timestamp lets every dashboard page resume the same walkthrough after navigation.
export function replayFrame() {
  if (typeof window === 'undefined') return null;
  const started = Number(window.sessionStorage.getItem(replayKey));
  if (!started || !Number.isFinite(started)) return null;
  return Math.min(lastFrame, Math.max(0, Math.floor((Date.now() - started) / frameMs)));
}

export function replayDelay() {
  const frame = replayFrame();
  if (frame === null || frame === lastFrame) return undefined;
  return frameMs - (Date.now() - Number(window.sessionStorage.getItem(replayKey))) % frameMs;
}

export function startReplay() {
  const frame = replayFrame();
  if (frame === null || frame === lastFrame) window.sessionStorage.setItem(replayKey, String(Date.now()));
  return replayStatus();
}

export function replayStatus(): SimulationStatus {
  const frame = replayFrame();
  if (frame === null) return { phase: 'idle' };
  if (frame === lastFrame) return { phase: 'complete', detail: 'Replay complete. Open the A/B test to compare the two groups.' };
  const detail = frame < 5 ? 'Buyer questions are arriving.'
    : frame < proposalFrame ? 'The buyer threshold has been reached.'
    : frame === proposalFrame ? 'The agent has proposed a change.'
    : frame === validationFrame ? 'The change passed the store rules.'
    : 'The A/B test is collecting sessions.';
  return { phase: 'running', detail };
}
