import type { ReactNode } from 'react';

interface Props {
  title: string;
  result: { data?: unknown; error?: string; loading: boolean };
  children?: ReactNode;
}

export function Placeholder({ title, result, children }: Props) {
  return <>
    <h1>{title} <small>TODO(wing-yi)</small></h1>
    {result.loading && <p role="status">Loading…</p>}
    {result.error && <p role="alert">{result.error}</p>}
    {children}
    {result.data !== undefined && <pre>{JSON.stringify(result.data, null, 2)}</pre>}
  </>;
}
