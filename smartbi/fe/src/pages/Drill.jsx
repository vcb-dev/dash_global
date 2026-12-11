import React, { useEffect, useState } from 'react';
import { api, fmtMoney, fmtN } from '../lib/api.js';
import { ResponsiveContainer, LineChart, Line, XAxis, YAxis, Tooltip, CartesianGrid, Legend, ComposedChart, Bar } from 'recharts';

export default function Drill({ filters }) {
  const [data, setData] = useState(null);

  useEffect(() => {
    if (!filters.sku) { setData(null); return; }
    api('/api/drill', filters).then(setData).catch(e => setData({ error: e.message }));
  }, [filters.from, filters.to, filters.sku]);

  if (!filters.sku) return <div className="empty">Nhập SKU để xem drill-down</div>;
  if (!data) return <div className="empty">Đang tải…</div>;
  if (data.error) return <div className="empty">Lỗi: {data.error}</div>;

  const k = data.kpi || {};
  const succ = k.orders ? (Number(k.success) / Number(k.orders)) * 100 : 0;

  return (
    <>
      <h2 className="h2">Trang 6 — Drill-down SKU {filters.sku}</h2>
      <p className="sub">Khung lọc chạy theo slicer · {data.range?.from}→{data.range?.to}</p>

      <div className="cards">
        <div className="card"><div className="k">GMV</div><div className="v">{fmtMoney(k.gmv)}</div></div>
        <div className="card"><div className="k">Số đơn</div><div className="v">{fmtN(k.orders)}</div></div>
        <div className="card"><div className="k">Tỉ lệ TC</div><div className="v">{succ.toFixed(1)}%</div></div>
      </div>
      <div className="cards">
        <div className="card"><div className="k">Ads spend</div><div className="v">{fmtMoney(k.ads)}</div></div>
        <div className="card"><div className="k">ROAS</div><div className="v">{k.roas ? Number(k.roas).toFixed(2) + 'x' : '—'}</div></div>
        <div className="card"><div className="k">Tồn trung bình</div><div className="v">{fmtN(k.inv_avg, 1)}</div></div>
      </div>

      <div className="panel">
        <h3>GMV vs Ads spend theo ngày</h3>
        <ResponsiveContainer width="100%" height={260}>
          <ComposedChart data={data.trend || []}>
            <CartesianGrid strokeDasharray="3 3" stroke="#2a3147" />
            <XAxis dataKey="d" stroke="#8b94a8" />
            <YAxis yAxisId="l" stroke="#8b94a8" tickFormatter={fmtMoney} />
            <YAxis yAxisId="r" orientation="right" stroke="#ffb020" tickFormatter={fmtMoney} />
            <Tooltip formatter={v => fmtMoney(v)} contentStyle={{ background: '#1e2538', border: '1px solid #2a3147' }} />
            <Legend />
            <Bar yAxisId="l" dataKey="gmv" fill="#7c5cff" radius={[4, 4, 0, 0]} />
            <Line yAxisId="r" type="monotone" dataKey="ads" stroke="#ffb020" strokeWidth={2} dot={false} />
          </ComposedChart>
        </ResponsiveContainer>
      </div>

      <div className="panel">
        <h3>DT theo kênh</h3>
        <table>
          <thead><tr><th>Kênh</th><th className="num">GMV</th><th className="num">Đơn</th></tr></thead>
          <tbody>
            {(data.kenh || []).map((r, i) => (
              <tr key={i}><td>{r.ten_kenh || '—'}</td><td className="num">{fmtMoney(r.gmv)}</td><td className="num">{fmtN(r.orders)}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
