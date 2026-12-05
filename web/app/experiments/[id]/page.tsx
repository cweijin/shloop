'use client';

import { useCallback } from 'react';
import { useParams } from 'next/navigation';
import { Placeholder } from '@/components/Placeholder';
import { api } from '@/lib/api';
import { useApi } from '@/lib/useApi';

export default function ExperimentDetail() {
  const { id } = useParams<{ id: string }>();
  const load = useCallback(() => api.experiment(id), [id]);
  return <Placeholder title="Experiment details" result={useApi(load, { pollMs: 2000 })} />;
}
