import React, { useEffect, useState } from 'react';
import Overview from './pages/Overview.jsx';
import Where from './pages/Where.jsx';
import When from './pages/When.jsx';
import Which from './pages/Which.jsx';
import Why from './pages/Why.jsx';
import Drill from './pages/Drill.jsx';
import { api } from './lib/api.js';

const PAGES = [
  { id: 'overview', name: '1. Tổng quan', Comp: Overview },
  { id: 'where', name: '2. Giảm ở đâu', Comp: Where },
  { id: 'when', name: '3. Giảm khi nào', Comp: When },
  { id: 'which', name: '4. SPU nào kéo', Comp: Which },
  { id: 'why', name: '5. Vì sao giảm', Comp: Why },
  { id: 'drill', name: '6. Drill-down', Comp: Drill },
];

export default function App() {
  const [page, setPage] = useState(() => (location.hash || '#overview').slice(1));
  const [filters, setFilters] = useState({
    from: '2026-10-01',
    to: '2026-10-31',
    kenh: '',
    sku: '',
  });
  const [kenhList, setKenhList] = useState([]);

  useEffect(() => {
    const on = () => setPage((location.hash || '#overview').slice(1));
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);

  useEffect(() => {
    api('/api/meta').then(r => setKenhList(r.kenh || [])).catch(() => {});
  }, []);

  const Current = (PAGES.find(p => p.id === page) || PAGES[0]).Comp;

  return (
    <div className="app">
      <aside className="side">
        <h1>Viễn Chí Bảo<br /><span style={{ color: 'var(--muted)', fontSize: 12 }}>SmartBI × Sapo × Ads</span></h1>
        <nav>
          {PAGES.map(p => (
            <a key={p.id} href={`#${p.id}`} className={page === p.id ? 'active' : ''}>{p.name}</a>
          ))}
        </nav>
      </aside>
      <main className="main">
        <div className="filters row">
          <div>
            <label>Từ ngày</label>
            <input type="date" value={filters.from} onChange={e => setFilters(f => ({ ...f, from: e.target.value }))} />
          </div>
          <div>
            <label>Đến ngày</label>
            <input type="date" value={filters.to} onChange={e => setFilters(f => ({ ...f, to: e.target.value }))} />
          </div>
          <div>
            <label>Kênh</label>
            <select value={filters.kenh} onChange={e => setFilters(f => ({ ...f, kenh: e.target.value }))}>
              <option value="">Tất cả</option>
              {kenhList.map(k => <option key={k} value={k}>{k}</option>)}
            </select>
          </div>
          {(page === 'why' || page === 'drill') && (
            <div>
              <label>SKU</label>
              <input placeholder="D0004…" value={filters.sku} onChange={e => setFilters(f => ({ ...f, sku: e.target.value }))} />
            </div>
          )}
        </div>
        <Current filters={filters} setFilters={setFilters} />
      </main>
    </div>
  );
}
