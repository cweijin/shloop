'use client';

import Link from 'next/link';
import { Placeholder } from '@/components/Placeholder';
import { api } from '@/lib/api';
import { useApi } from '@/lib/useApi';

export default function Experiments() {
  const result = useApi(api.experiments);
  return <Placeholder title="Experiments" result={result}>
    <ul>{result.data?.map(e => <li key={e.id}>
      <Link href={'/experiments/' + encodeURIComponent(e.id)}>{e.id} · {e.status}</Link>
    </li>)}</ul>
  </Placeholder>;
}
