'use client';

import { useSyncExternalStore } from 'react';

export type DataSource = 'demo' | 'api';
const key = 'shloop:dashboard:source';
const defaultSource = (): DataSource => (process.env.NEXT_PUBLIC_FIXTURES === '1' ? 'demo' : 'api');

export function dataSource(): DataSource {
  if (typeof window === 'undefined') return defaultSource();
  const saved = window.localStorage.getItem(key);
  return saved === 'demo' || saved === 'api' ? saved : defaultSource();
}

export function selectSource(source: DataSource) {
  window.localStorage.setItem(key, source);
  window.dispatchEvent(new Event('shloop:source'));
}

function subscribe(callback: () => void) {
  window.addEventListener('storage', callback);
  window.addEventListener('shloop:source', callback);
  return () => {
    window.removeEventListener('storage', callback);
    window.removeEventListener('shloop:source', callback);
  };
}

export function useDataSource() {
  return useSyncExternalStore(subscribe, dataSource, defaultSource);
}
