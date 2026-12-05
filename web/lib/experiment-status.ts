const states = {
  queued: { phase: 'queued', label: 'Queued', loopLabel: 'Test queued', tone: 'neutral', symbol: '…' },
  running: { phase: 'active', label: 'Running', loopLabel: 'Test running', tone: 'blue', symbol: '●' },
  evaluating: { phase: 'active', label: 'Evaluating', loopLabel: 'Evaluating results', tone: 'blue', symbol: '◐' },
  awaiting_outcome: { phase: 'pending', label: 'Awaiting recorded outcome', loopLabel: 'Awaiting recorded outcome', tone: 'neutral', symbol: '…' },
  promoted: { phase: 'finished', label: 'Version B won · now live', loopLabel: 'Change is live', tone: 'green', symbol: '✓' },
  demoted: { phase: 'finished', label: 'Original kept', loopLabel: 'Original kept', tone: 'red', symbol: '×' },
  model_failed: { phase: 'finished', label: 'Model failed', loopLabel: 'Page judgment failed', tone: 'red', symbol: '×' },
  held: { phase: 'finished', label: 'No clear winner · A kept', loopLabel: 'No clear winner', tone: 'neutral', symbol: '≈' },
} as const;

export function experimentStatus(status: keyof typeof states) {
  return states[status];
}
