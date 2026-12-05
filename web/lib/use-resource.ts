'use client';
import { useEffect, useState } from 'react';
import { useDataSource, type DataSource } from './source';

export function refreshData() {
  window.dispatchEvent(new Event('shloop:refresh'));
}

export function useResource<T>(load: (id: string) => Promise<T>, id = '') {
  const source = useDataSource();
  const [state, setState] = useState<{ id: string; source: DataSource; data?: T; error?: string }>({
    id,
    source,
  });
  useEffect(() => {
    let active = true;
    let revision = 0;
    async function update() {
      const current = ++revision;
      try {
        const data = await load(id);
        if (active && current === revision) setState({ id, source, data });
      } catch (e) {
        if (active && current === revision)
          setState((previous) => ({
            id,
            source,
            data: previous.id === id && previous.source === source ? previous.data : undefined,
            error: e instanceof Error ? e.message : 'Unable to load data.',
          }));
      }
    }
    const visibleUpdate = () => {
      if (!document.hidden) void update();
    };
    void update();
    const timer = source === 'demo' ? undefined : window.setInterval(visibleUpdate, 15000);
    window.addEventListener('shloop:refresh', update);
    window.addEventListener('storage', visibleUpdate);
    document.addEventListener('visibilitychange', visibleUpdate);
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener('shloop:refresh', update);
      window.removeEventListener('storage', visibleUpdate);
      document.removeEventListener('visibilitychange', visibleUpdate);
    };
  }, [load, id, source]);
  return state.id === id && state.source === source ? state : { id, data: undefined, error: undefined };
}
