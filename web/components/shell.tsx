'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState } from 'react';
import { selectSource, useDataSource } from '@/lib/source';

const pages = [
  ['/', 'Business overview'],
  ['/agentic-loop', 'Agentic Loop'],
  ['/suggestions', 'AI suggestions'],
  ['/products', 'Products'],
  ['/experiments', 'A/B tests'],
  ['/enquiries', 'Buyer questions'],
  ['/events', 'Shop events'],
  ['/more', 'More'],
];
export default function Shell({ children }: { children: React.ReactNode }) {
  const source = useDataSource();
  const path = usePathname();
  const [menu, setMenu] = useState(false);
  return (
    <div className="app-shell">
      <a className="skip" href="#content">
        Skip to content
      </a>
      <aside className={'sidebar' + (menu ? ' is-open' : '')}>
        <div className="brand-row">
          <Link className="brand" href="/" onClick={() => setMenu(false)}>
            Shloop
            <span>
              Merchant dashboard
              <em className="mobile-source"> · {source === 'demo' ? 'Demo data' : 'Connected API'}</em>
            </span>
          </Link>
          <button
            className="menu-toggle"
            aria-label={menu ? 'Close navigation' : 'Open navigation'}
            aria-expanded={menu}
            aria-controls="main-navigation"
            onClick={() => setMenu(!menu)}
          >
            {menu ? 'Close' : 'Menu'}
          </button>
        </div>
        <nav id="main-navigation" aria-label="Dashboard">
          {pages.map(([href, label]) => {
            const active = href === '/' ? path === href : path === href || path.startsWith(href + '/');
            return (
              <Link
                key={href}
                href={href}
                aria-current={active ? 'page' : undefined}
                className={active ? 'nav-active' : ''}
                onClick={() => setMenu(false)}
              >
                {label}
              </Link>
            );
          })}
        </nav>
        <div className="source-info">
          <label htmlFor="dashboard-source">Data source</label>
          <select
            id="dashboard-source"
            value={source}
            onChange={(e) => selectSource(e.target.value === 'api' ? 'api' : 'demo')}
          >
            <option value="demo">Demo data</option>
            <option value="api">Connected API</option>
          </select>
        </div>
      </aside>
      <main key={source} id="content" tabIndex={-1}>
        {children}
      </main>
    </div>
  );
}
