'use client';
import type { ReactNode } from 'react';
import { refreshData } from '@/lib/use-resource';
import { experimentStatus } from '@/lib/experiment-status';
import type { Experiment, Verdict } from '@/lib/types';

export function Heading({
  title,
  children,
  accented = false,
}: {
  title: string;
  children?: ReactNode;
  accented?: boolean;
}) {
  return (
    <header className="page-heading">
      <h1 className={accented ? 'accented-title' : undefined}>{title}</h1>
      {children && <p>{children}</p>}
    </header>
  );
}
export function Badge({ children, tone = 'neutral' }: { children: ReactNode; tone?: string }) {
  return <span className={'badge ' + tone}>{children}</span>;
}
export function Status({ status }: { status: Experiment['status'] }) {
  const { tone, symbol, label } = experimentStatus(status);
  return (
    <Badge tone={tone}>
      <span aria-hidden="true">{symbol} </span>
      {label}
    </Badge>
  );
}
export function BlockingRules({ verdict, title }: { verdict: Verdict; title?: string }) {
  const rules = [...new Set(verdict.violations.filter((rule) => rule.trim()))];
  return (
    <div className="violation">
      <strong>{title ?? (rules.length > 1 ? 'Blocking rules' : 'Blocking rule')}</strong>
      {rules.length ? (
        <ul>
          {rules.map((rule) => (
            <li key={rule}>{rule}</li>
          ))}
        </ul>
      ) : (
        <p>The validator did not supply the rule.</p>
      )}
    </div>
  );
}
export function Notice({ errors = [] }: { errors: (string | undefined)[] }) {
  const unique = [...new Set(errors.filter(Boolean))];
  return unique.length ? (
    <div role="alert" className="notice">
      {unique.join(' ')}{' '}
      <button className="text-btn" onClick={refreshData}>
        Retry
      </button>
    </div>
  ) : null;
}
export function Empty({ children }: { children: ReactNode }) {
  return <p className="empty">{children}</p>;
}
export function Loading() {
  return (
    <p role="status" className="loading">
      Loading dashboard data…
    </p>
  );
}
export function Search({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <input
      className="search"
      type="search"
      aria-label="Search by name or ID"
      placeholder="Search by name or ID"
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}
export function Filters({
  items,
  selected,
  onSelect,
  label,
}: {
  items: string[];
  selected: string;
  onSelect: (v: string) => void;
  label: string;
}) {
  return (
    <div className="filters" role="group" aria-label={label}>
      {items.map((i) => (
        <button
          key={i}
          className={'pill ' + (selected === i ? 'selected' : '')}
          aria-pressed={selected === i}
          onClick={() => onSelect(i)}
        >
          {i}
        </button>
      ))}
    </div>
  );
}
