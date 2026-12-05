'use client';

import { useCallback, useState } from 'react';
import { Placeholder } from '@/components/Placeholder';
import { api } from '@/lib/api';
import { useApi } from '@/lib/useApi';

export default function Suggestions() {
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState('');
  const result = useApi(useCallback(() => api.proposals(), [revision]));
  async function approve(id: string) {
    try { await api.approve(id); setError(''); setRevision(n => n + 1); }
    catch (cause) { setError(String(cause)); }
  }
  return <Placeholder title="Suggestions" result={result}>
    {error && <p role="alert">{error}</p>}
    {result.data?.filter(entry => entry.verdict.status === 'needs_approval').map(({ proposal }) =>
      <button key={proposal.id} onClick={() => approve(proposal.id)}>Approve {proposal.id}</button>)}
  </Placeholder>;
}
