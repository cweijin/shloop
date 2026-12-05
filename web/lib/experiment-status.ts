const states = {
  queued: { phase: 'queued', label: 'Queued', loopLabel: 'Test queued', tone: 'neutral', symbol: '…' },
  running: { phase: 'active', label: 'Running', loopLabel: 'Test running', tone: 'blue', symbol: '●' },
  evaluating: { phase: 'active', label: 'Evaluating', loopLabel: 'Evaluating results', tone: 'blue', symbol: '◐' },
  awaiting_outcome: { phase: 'pending', label: 'Awaiting recorded outcome', loopLabel: 'Awaiting recorded outcome', tone: 'neutral', symbol: '…' },
  promoted: { phase: 'finished', label: 'Version B won', loopLabel: 'Change is live', tone: 'green', symbol: '✓' },
  demoted: { phase: 'finished', label: 'Original kept', loopLabel: 'Original kept', tone: 'red', symbol: '×' },
  held: { phase: 'finished', label: 'No clear winner · A kept', loopLabel: 'No clear winner', tone: 'neutral', symbol: '≈' },
  model_failed: { phase: 'finished', label: 'Stopped · model check failed', loopLabel: 'Test stopped', tone: 'red', symbol: '■' },
} as const;

export function experimentStatus(status: unknown) {
  if (typeof status === 'string' && Object.hasOwn(states, status)) return states[status as keyof typeof states];
  return { phase: 'unknown', label: 'Unknown test status', loopLabel: 'Test status unknown', tone: 'neutral', symbol: '?' } as const;
}
