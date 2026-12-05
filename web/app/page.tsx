'use client';

import { Placeholder } from '@/components/Placeholder';
import { api } from '@/lib/api';
import { useApi } from '@/lib/useApi';

export default function Overview() {
  return <Placeholder title="Overview" result={useApi(api.overview)} />;
}
