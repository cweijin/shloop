import type { Patch, Product } from '@/lib/types';
import { rm } from '@/lib/format';
import { bundleLines } from '@/lib/experiment-display';

interface Props {
  patches: Patch[];
  products?: Product[];
  beforeLabel?: string;
  afterLabel?: string;
}

function changes(patch: Patch, products?: Product[]): { before: string; after: string[] } {
  const value = patch.payload;
  const item = products?.find(p => p.id === patch.target.replace(/^product:/, ''));
  const unavailable = 'Earlier page unavailable';
  switch (patch.type) {
    case 'update_content': {
      const name = value.field === 'name' || typeof value.title === 'string';
      return { before: (name ? item?.name : item?.page.description) ?? unavailable,
        after: [String(value.value ?? value.title ?? value.description ?? '')] };
    }
    case 'add_faq': {
      const q = String(value.q ?? value.question ?? '');
      return { before: item ? item.page.faq.find(f => f.question === q)?.answer ?? 'No FAQ for this question' : unavailable,
        after: [q, String(value.a ?? value.answer ?? '')] };
    }
    case 'add_option_group': {
      const label = String(value.label ?? value.name ?? 'New option');
      const old = item?.page.option_groups.find(g => g.name === label);
      const options = Array.isArray(value.values) ? value.values.map(v => String(v.label) +
        (typeof v.surcharge === 'number' && v.surcharge !== 0 ? ' (' + rm(v.surcharge) + ' extra)' : ''))
        : Array.isArray(value.options) ? value.options.map(String) : [];
      return { before: item ? old?.options.join(', ') ?? 'No ' + label.toLowerCase() + ' selector' : unavailable,
        after: [label, ...(typeof value.required === 'boolean' ? [value.required ? 'Required choice' : 'Optional choice'] : []), ...options] };
    }
    case 'add_bundle': {
      const contents = Array.isArray(value.items) ? value.items : [];
      const catalog = (products ?? []).map(p => ({ id: p.id, name: p.name, price: p.base_price }));
      const lines = bundleLines(contents, value.price, catalog);
      return { before: products ? 'Current page, no bundle' : unavailable, after: [String(value.name), ...lines] };
    }
  }
}

export function PatchChanges({ patches, products, beforeLabel = 'Before', afterLabel = 'After' }: Props) {
  return patches.map(patch => {
    const { before, after } = changes(patch, products);
    return (
      <dl className="change-lines" key={patch.id}>
        <div className="change-row">
          <dt>{beforeLabel}</dt>
          <dd>{before}</dd>
        </div>
        <div className="change-row">
          <dt>{afterLabel}</dt>
          <dd>{after.map((line, i) => <div key={i}>{line}</div>)}</dd>
        </div>
      </dl>
    );
  });
}
