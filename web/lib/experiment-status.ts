const states = {
  queued: { phase: 'queued', label: 'Queued', loopLabel: 'Test queued', tone: 'neutral', symbol: '…' },
  running: { phase: 'active', label: 'Running', loopLabel: 'Test running', tone: 'blue', symbol: '●' },
  evaluating: { phase: 'active', label: 'Evaluating', loopLabel: 'Evaluating results', tone: 'blue', symbol: '◐' },
  promoted: { phase: 'finished', label: 'Version B won · now live', loopLabel: 'Change is live', tone: 'green', symbol: '✓' },
  demoted: { phase: 'finished', label: 'Version A kept · B sold less', loopLabel: 'Original kept', tone: 'red', symbol: '×' },
  held: { phase: 'finished', label: 'No clear winner · A kept', loopLabel: 'No clear winner', tone: 'neutral', symbol: '≈' },
} as const;

export function experimentStatus(status: keyof typeof states) {
  return states[status];
}
