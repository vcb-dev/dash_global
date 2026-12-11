import React, { useEffect, useMemo, useState } from 'react';
import { api, fmtMoney, delta } from '../lib/api.js';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, Cell } from 'recharts';

export default function Which({ filters, setFilters }) {
  const [data, setData] = useState(null);

  useEffect(() => {
    api('/api/which', filters).then(setData).catch(e => setData({ error: e.message }));
  }, [filters.from, filters.to]);

  const rows = useMemo(() => {
    if (!data?.current) return [];
    const prev = new Map((data.previous || []).map(r => [r.sku, r]));
    return (data.current || []).map(r => {
      const p = prev.get(r.sku) || {};
      return {
        sku: r.sku,
        name: r.name || r.sku,
        ptype: r.ptype || '',
        gmv: Number(r.gmv || 0),
        orders: Number(r.orders || 0),
        ads: Number(r.ads || 0),
        prev: Number(p.gmv || 0),
        d: delta(r.gmv, p.gmv),
        deltaAbs: Number(r.gmv || 0) - Number(p.gmv || 0),
      };
    }).sort((a, b) => a.deltaAbs - b.deltaAbs);
  }, [data]);

  if (!data) return <div className="empty">Đang tải…</div>;
  if (data.error) return <div className="empty">Lỗi: {data.error}</div>;

  const top5Drop = rows.slice(0, 5);
  const top5Lift = rows.slice(-5).reverse();

  return (
    <>
      <h2 className="h2">Trang 4 — SPU nào kéo giảm?</h2>
      <p className="sub">Top ±Δ GMV so kỳ trước</p>

      <div className="grid2">
        <div className="panel">
          <h3>Top 5 SPU kéo giảm</h3>
          <ResponsiveContainer width="100%" height={260}>
            <BarChart data={top5Drop} layout="vertical" margin={{ left: 80 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#2a3147" />
              <XAxis type="number" stroke="#8b94a8" tickFormatter={fmtMoney} />
              <YAxis type="category" dataKey="sku" stroke="#8b94a8" width={80} />
              <Tooltip formatter={v => fmtMoney(v)} contentStyle={{ background: '#1e2538', border: '1px solid #2a3147' }} />
              <Bar dataKey="deltaAbs" radius={[0, 6, 6, 0]}>
                {top5Drop.map((_, i) => <Cell key={i} fill="#ff5a68" />)}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
        <div className="panel">
          <h3>Top 5 SPU bù đắp</h3>
          <ResponsiveContainer width="100%" height={260}>
            <BarChart data={top5Lift} layout="vertical" margin={{ left: 80 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#2a3147" />
              <XAxis type="number" stroke="#8b94a8" tickFormatter={fmtMoney} />
              <YAxis type="category" dataKey="sku" stroke="#8b94a8" width={80} />
              <Tooltip formatter={v => fmtMoney(v)} contentStyle={{ background: '#1e2538', border: '1px solid #2a3147' }} />
              <Bar dataKey="deltaAbs" radius={[0, 6, 6, 0]}>
                {top5Lift.map((_, i) => <Cell key={i} fill="#19c37d" />)}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      <div className="panel">
        <h3>Bảng SPU — click SKU để Why/Drill</h3>
        <table>
          <thead>
            <tr><th>SKU</th><th>Tên</th><th>Loại</th><th className="num">GMV</th><th className="num">Kỳ trước</th><th className="num">Δ %</th><th className="num">Đơn</th><th className="num">Ads</th></tr>
          </thead>
          <tbody>
            {rows.slice(0, 50).map((r, i) => (
              <tr key={i} onClick={() => setFilters(f => ({ ...f, sku: r.sku }))} style={{ cursor: 'pointer' }}>
                <td><span className="badge">{r.sku}</span></td>
                <td>{r.name}</td>
                <td>{r.ptype}</td>
                <td className="num">{fmtMoney(r.gmv)}</td>
                <td className="num">{fmtMoney(r.prev)}</td>
                <td className="num">{r.d == null ? '—' : <span className={'badge ' + (r.d >= 0 ? 'good' : 'bad')}>{r.d.toFixed(1)}%</span>}</td>
                <td className="num">{r.orders}</td>
                <td className="num">{fmtMoney(r.ads)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
