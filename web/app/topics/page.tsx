'use client';

import { Placeholder } from '@/components/Placeholder';
import { api } from '@/lib/api';
import { useApi } from '@/lib/useApi';

export default function Topics() {
  return <Placeholder title="Topics" result={useApi(api.topics)} />;
}
