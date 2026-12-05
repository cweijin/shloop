'use client';
import { useEffect, useState } from 'react';
import { replayDelay } from './simulation';
import { useDataSource, type DataSource } from './source';

export function refreshData() {
  window.dispatchEvent(new Event('shloop:refresh'));
}

export const liveUpdates = { pollMs: 1000 };

export function useResource<T>(
  load: (id: string, previous: T | undefined, requestNextPage: () => void) => Promise<T>,
  { id = '', pollMs = 15000 }: { id?: string; pollMs?: number } = {},
) {
  const source = useDataSource();
  const [state, setState] = useState<{ id: string; source: DataSource; data?: T; error?: string }>({
    id,
    source,
  });
  useEffect(() => {
    let previous: T | undefined;
    let active = true;
    let loading = false;
    let refreshPending = false;
    let timer: number | undefined;

    async function update() {
      window.clearTimeout(timer);
      if (!active || document.hidden) return;
      if (loading) {
        refreshPending = true;
        return;
      }
      loading = true;
      refreshPending = false;
      let nextPage = false;
      try {
        const data = await load(id, previous, () => {
          nextPage = true;
        });
        if (active) {
          previous = data;
          if (!refreshPending) {
            setState((state) =>
              state.source === source && state.id === id && state.data === data && !state.error
                ? state
                : { id, source, data },
            );
          }
        }
      } catch (e) {
        if (active && !refreshPending)
          setState((previous) => ({
            id,
            source,
            data: previous.id === id && previous.source === source ? previous.data : undefined,
            error: e instanceof Error ? e.message : 'Unable to load data.',
          }));
      } finally {
        loading = false;
        if (active && !document.hidden) {
          if (refreshPending || (source === 'api' && nextPage)) {
            void update();
          } else {
            const next = source === 'api' ? pollMs : replayDelay();
            if (next !== undefined) timer = window.setTimeout(update, next);
          }
        }
      }
    }
    void update();
    window.addEventListener('shloop:refresh', update);
    window.addEventListener('storage', update);
    document.addEventListener('visibilitychange', update);
    return () => {
      active = false;
      window.clearTimeout(timer);
      window.removeEventListener('shloop:refresh', update);
      window.removeEventListener('storage', update);
      document.removeEventListener('visibilitychange', update);
    };
  }, [load, id, source, pollMs]);
  return state.id === id && state.source === source ? state : { id, source, data: undefined, error: undefined };
}
