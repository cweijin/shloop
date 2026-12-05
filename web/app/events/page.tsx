'use client';

import { Placeholder } from '@/components/Placeholder';
import { api } from '@/lib/api';
import { useApi } from '@/lib/useApi';

export default function Events() {
  return <Placeholder title="Events" result={useApi(api.events)} />;
}
