'use client';

import { useEffect, useState } from 'react';

export function useApi<T>(fn: () => Promise<T>, { pollMs }: { pollMs?: number } = {}) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    setLoading(true);
    setData(undefined);
    setError(undefined);
    async function load() {
      try {
        const result = await fn();
        if (active) { setData(result); setError(undefined); }
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : String(cause));
      } finally {
        if (active) {
          setLoading(false);
          if (pollMs) timer = setTimeout(load, pollMs);
        }
      }
    }
    void load();
    return () => { active = false; clearTimeout(timer); };
  }, [fn, pollMs]);
  return { data, error, loading };
}
