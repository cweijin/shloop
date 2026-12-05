'use client';
import { useState } from 'react';
import Link from 'next/link';
import { api } from '@/lib/api';
import { date } from '@/lib/format';
import { decisionSummary, testType } from '@/lib/experiment-display';
import { useResource, refreshData } from '@/lib/use-resource';
import type { Product, StoreVersion } from '@/lib/types';
import { Badge, Empty, Heading, Loading, Notice } from './ui';
import { PatchChanges } from './patch-changes';

function VersionChanges({ version }: { version: StoreVersion }) {
  const parent = useResource(api.versionSnapshot, { id: version.parentId!, pollMs: 86400000 });
  return <>
    <Notice errors={[parent.error]} />
    {parent.data === undefined && !parent.error ? <Loading /> :
      <PatchChanges patches={version.patches} products={parent.data?.products} beforeLabel="Before" afterLabel="After" />}
  </>;
}

function titleFor(version: StoreVersion, products?: Product[]) {
  if (!version.patches.length) return version.parentId ? 'Catalog restored' : 'Original catalog';
  const subjects = version.patches.map(p => {
    if (p.type === 'add_bundle') return String(p.payload.name ?? 'Bundle');
    if (p.type === 'update_content' && p.payload.field === 'name') return String(p.payload.value);
    const id = p.target.replace(/^product:/, '');
    return products?.find(item => item.id === id)?.name ?? id;
  });
  return [...new Set(subjects)].join(', ') + ' · ' + testType(version.patches);
}

export function Versions() {
  const versions = useResource(api.versions), store = useResource(api.store), trials = useResource(api.experiments);
  const [confirm, setConfirm] = useState(''), [busy, setBusy] = useState(false), [message, setMessage] = useState('');
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  async function restore(id: string) {
    setBusy(true);
    setMessage('');
    try {
      await api.rollback(id);
      refreshData();
      setMessage('Restored the catalog from ' + id + '.');
      setConfirm('');
    } catch (e) { setMessage(e instanceof Error ? e.message : 'Restore failed.'); }
    finally { setBusy(false); }
  }
  return <>
    <Link href="/products" className="back">← All products</Link>
    <Heading title="Store version history">See what changed, which test led to it, and which version buyers see.</Heading>
    <Notice errors={[versions.error, store.error, trials.error]} />
    <p role="status" className="action-message">{message}</p>
    {!versions.data && !versions.error && <Loading />}
    {versions.data?.length === 0 && <Empty>No recorded versions.</Empty>}
    {versions.data?.map((v, i) => {
      const id = v.experimentId ?? /^experiment (\S+) promoted$/.exec(v.reason)?.[1];
      const trial = trials.data?.find(t => t.id === id);
      const title = titleFor(v, store.data?.products);
      const open = expanded[v.id] ?? i === 0;
      return <section className="panel version" key={v.id}>
        <div className="section-head"><h2 className="product-name" title={title}>{title}</h2>
          {v.id === store.data?.versionId && <Badge tone="green">Live</Badge>}</div>
        {v.createdAt && <p>{date(v.createdAt, true)}</p>}
        {id && <p><Link href={'/experiments/' + encodeURIComponent(id)}>View A/B test</Link>
          {trial && <> · {decisionSummary(trial)}</>}</p>}
        {!id && <p>{v.reason}</p>}
        {v.parentId && v.patches.length > 0 && <details open={open} onToggle={e => {
          const next = e.currentTarget.open;
          setExpanded(existing => existing[v.id] === next ? existing : { ...existing, [v.id]: next });
        }}><summary>Before and after</summary>{open && <VersionChanges version={v} />}</details>}
        <p className="muted"><small>Version {v.id}{v.parentId ? ' · Parent ' + v.parentId : ''}</small></p>
        {store.data && v.id !== store.data.versionId && (confirm === v.id ? <div className="confirm">
          <strong>Restore this catalog version for buyers?</strong>
          <button disabled={busy} className="primary" onClick={() => restore(v.id)}>{busy ? 'Restoring…' : 'Confirm restore'}</button>
          <button disabled={busy} className="secondary" onClick={() => setConfirm('')}>Cancel</button>
        </div> : <button className="secondary" disabled={busy} onClick={() => setConfirm(v.id)}>Restore this version</button>)}
      </section>;
    })}
  </>;
}
