import React, { useEffect, useMemo, useState } from 'react';
import { api, fmtMoney, fmtN, delta } from '../lib/api.js';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, Cell } from 'recharts';

export default function Where({ filters }) {
  const [data, setData] = useState(null);

  useEffect(() => {
    api('/api/where', filters).then(setData).catch(e => setData({ error: e.message }));
  }, [filters.from, filters.to]);

  const rows = useMemo(() => {
    if (!data?.current) return [];
    const prev = new Map((data.previous || []).map(r => [r.ten_kenh + '|' + r.product_type, r]));
    return (data.current || []).map(r => {
      const p = prev.get(r.ten_kenh + '|' + r.product_type) || {};
      return {
        kenh: r.ten_kenh,
        ptype: r.product_type || '(chưa phân loại)',
        gmv: Number(r.gmv || 0),
        orders: Number(r.orders || 0),
        prevGmv: Number(p.gmv || 0),
        d: delta(r.gmv, p.gmv),
      };
    });
  }, [data]);

  if (!data) return <div className="empty">Đang tải…</div>;
  if (data.error) return <div className="empty">Lỗi: {data.error}</div>;

  const byKenh = Object.values(rows.reduce((acc, r) => {
    const k = r.kenh || '(trống)';
    acc[k] = acc[k] || { name: k, gmv: 0, prev: 0 };
    acc[k].gmv += r.gmv; acc[k].prev += r.prevGmv;
    return acc;
  }, {})).map(r => ({ ...r, delta: r.gmv - r.prev })).sort((a, b) => a.delta - b.delta).slice(0, 10);

  return (
    <>
      <h2 className="h2">Trang 2 — Giảm ở đâu?</h2>
      <p className="sub">Phân rã ΔDT theo kênh × phân loại SPU</p>

      <div className="panel">
        <h3>Top kênh kéo Δ GMV (so kỳ trước)</h3>
        <ResponsiveContainer width="100%" height={300}>
          <BarChart data={byKenh} layout="vertical" margin={{ left: 100 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#2a3147" />
            <XAxis type="number" stroke="#8b94a8" tickFormatter={fmtMoney} />
            <YAxis type="category" dataKey="name" stroke="#8b94a8" width={120} />
            <Tooltip formatter={v => fmtMoney(v)} contentStyle={{ background: '#1e2538', border: '1px solid #2a3147' }} />
            <Bar dataKey="delta" radius={[0, 6, 6, 0]}>
              {byKenh.map((r, i) => <Cell key={i} fill={r.delta >= 0 ? '#19c37d' : '#ff5a68'} />)}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>

      <div className="panel">
        <h3>Bảng chi tiết — click 1 dòng để sang Drill-down</h3>
        <table>
          <thead>
            <tr>
              <th>Kênh</th><th>Phân loại SPU</th>
              <th className="num">GMV kỳ</th><th className="num">GMV kỳ trước</th>
              <th className="num">Δ %</th><th className="num">Đơn</th>
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, 50).map((r, i) => (
              <tr key={i}>
                <td>{r.kenh || '—'}</td>
                <td>{r.ptype}</td>
                <td className="num">{fmtMoney(r.gmv)}</td>
                <td className="num">{fmtMoney(r.prevGmv)}</td>
                <td className="num">{r.d == null ? '—' : <span className={'badge ' + (r.d >= 0 ? 'good' : 'bad')}>{r.d.toFixed(1)}%</span>}</td>
                <td className="num">{fmtN(r.orders)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
