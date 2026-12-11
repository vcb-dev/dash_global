import React, { useEffect, useMemo, useState } from 'react';
import { api, fmtMoney } from '../lib/api.js';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid } from 'recharts';

const DOW = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];

export default function When({ filters }) {
  const [data, setData] = useState(null);

  useEffect(() => {
    api('/api/when', filters).then(setData).catch(e => setData({ error: e.message }));
  }, [filters.from, filters.to]);

  const { heatByDay, byDow, max } = useMemo(() => {
    const rows = data?.rows || [];
    const dow = Array(7).fill(0).map((_, i) => ({ name: DOW[(i + 1) % 7], v: 0, n: 0 }));
    let mx = 0;
    const heat = rows.map(r => {
      const v = Number(r.gmv || 0);
      mx = Math.max(mx, v);
      const idx = (Number(r.dow) % 7); // CH DoW: 1..7 = Mon..Sun
      dow[idx === 7 ? 6 : idx - 1].v += v;
      dow[idx === 7 ? 6 : idx - 1].n += 1;
      return { d: r.d, v };
    });
    dow.forEach(x => (x.v = x.n ? x.v / x.n : 0));
    return { heatByDay: heat, byDow: dow, max: mx };
  }, [data]);

  if (!data) return <div className="empty">Đang tải…</div>;
  if (data.error) return <div className="empty">Lỗi: {data.error}</div>;

  return (
    <>
      <h2 className="h2">Trang 3 — Giảm khi nào?</h2>
      <p className="sub">Heatmap ngày × GMV · DoW trung bình</p>

      <div className="panel">
        <h3>Heatmap DT theo ngày — đậm = cao</h3>
        <div className="hot">
          {heatByDay.map((r, i) => {
            const t = max ? r.v / max : 0;
            const bg = `rgba(124, 92, 255, ${0.15 + t * 0.85})`;
            return <div key={i} className="cell" title={`${r.d}: ${fmtMoney(r.v)}`} style={{ background: bg }} />;
          })}
        </div>
      </div>

      <div className="grid2">
        <div className="panel">
          <h3>DT trung bình theo thứ (DoW)</h3>
          <ResponsiveContainer width="100%" height={260}>
            <BarChart data={byDow}>
              <CartesianGrid strokeDasharray="3 3" stroke="#2a3147" />
              <XAxis dataKey="name" stroke="#8b94a8" />
              <YAxis stroke="#8b94a8" tickFormatter={fmtMoney} />
              <Tooltip formatter={v => fmtMoney(v)} contentStyle={{ background: '#1e2538', border: '1px solid #2a3147' }} />
              <Bar dataKey="v" fill="#7c5cff" radius={[6, 6, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
        <div className="panel">
          <h3>Line DT theo ngày</h3>
          <ResponsiveContainer width="100%" height={260}>
            <BarChart data={heatByDay}>
              <CartesianGrid strokeDasharray="3 3" stroke="#2a3147" />
              <XAxis dataKey="d" stroke="#8b94a8" />
              <YAxis stroke="#8b94a8" tickFormatter={fmtMoney} />
              <Tooltip formatter={v => fmtMoney(v)} contentStyle={{ background: '#1e2538', border: '1px solid #2a3147' }} />
              <Bar dataKey="v" fill="#38bdf8" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
    </>
  );
}
