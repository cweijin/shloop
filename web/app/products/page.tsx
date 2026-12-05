'use client';

import { useCallback, useState } from 'react';
import { Placeholder } from '@/components/Placeholder';
import { api } from '@/lib/api';
import { useApi } from '@/lib/useApi';

async function catalog() {
  const [products, versions] = await Promise.all([api.products(), api.versions()]);
  return { products, versions };
}

export default function Products() {
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState('');
  const result = useApi(useCallback(() => catalog(), [revision]));
  async function rollback(id: string) {
    try { await api.rollback(id); setError(''); setRevision(n => n + 1); }
    catch (cause) { setError(String(cause)); }
  }
  return <Placeholder title="Products" result={result}>
    {error && <p role="alert">{error}</p>}
    {result.data?.versions.map(v => <button key={v.id} onClick={() => rollback(v.id)}>Roll back to {v.id}</button>)}
  </Placeholder>;
}
