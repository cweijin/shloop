import type { Patch, Product } from '@/lib/types';

export function PatchChanges({ patches, products }: { patches: Patch[]; products: Product[] }) {
  return patches.map((patch) => {
    const item = products.find((p) => p.id === patch.target.replace(/^product:/, ''));
    const value = patch.payload;
    if (patch.type === 'update_content') {
      const name = value.field === 'name' || typeof value.title === 'string';
      const before = name ? item?.name : item?.page.description;
      const after = String(value.value ?? value.title ?? value.description ?? '');
      return (
        <div className="change-lines" key={patch.id}>
          {before && (
            <div>
              <strong>Current {name ? 'name' : 'description'}</strong> {before}
            </div>
          )}
          <div>
            <strong>Proposed {name ? 'name' : 'description'}</strong> {after}
          </div>
        </div>
      );
    }
    if (patch.type === 'add_option_group') {
      const options = Array.isArray(value.values) ? value.values.map((v) => String(v.label)) : value.options;
      return (
        <div className="change-lines" key={patch.id}>
          <strong>{String(value.label ?? value.name ?? 'New option')}</strong>
          <div className="chips">
            {Array.isArray(options) &&
              options.map((choice) => <span key={String(choice)}>{String(choice)}</span>)}
          </div>
        </div>
      );
    }
    if (patch.type === 'add_faq') {
      return (
        <div className="change-lines" key={patch.id}>
          <strong>{String(value.q ?? value.question)}</strong>
          <div>{String(value.a ?? value.answer)}</div>
        </div>
      );
    }
    return <p key={patch.id}>New bundle · {String(value.name)}</p>;
  });
}
