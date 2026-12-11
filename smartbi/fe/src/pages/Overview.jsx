import React, { useEffect, useState } from 'react';
import { api, fmtMoney, fmtN, delta } from '../lib/api.js';
import { ResponsiveContainer, LineChart, Line, XAxis, YAxis, Tooltip, PieChart, Pie, Cell, BarChart, Bar, CartesianGrid } from 'recharts';

const C = ['#7c5cff', '#19c37d', '#ffb020', '#ff5a68', '#38bdf8', '#f472b6'];

function Card({ k, v, d }) {
  const cls = d == null ? '' : d >= 0 ? 'up' : 'down';
  return (
    <div className="card">
      <div className="k">{k}</div>
      <div className="v">{v}</div>
      {d != null && <div className={'d ' + cls}>{d >= 0 ? '▲' : '▼'} {Math.abs(d).toFixed(1)}% vs kỳ trước</div>}
    </div>
  );
}

export default function Overview({ filters }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setLoading(true);
    api('/api/overview', filters).then(setData).catch(e => setData({ error: e.message })).finally(() => setLoading(false));
  }, [filters.from, filters.to, filters.kenh]);

  if (loading) return <div className="empty">Đang tải…</div>;
  if (!data) return null;
  if (data.error) return <div className="empty">Lỗi: {data.error}</div>;

  const cur = data.current || {};
  const prev = data.previous || {};
  const succRate = cur.orders ? (cur.orders_success / cur.orders) * 100 : 0;
  const cancRate = cur.orders ? (cur.cancelled / cur.orders) * 100 : 0;
  const roas = cur.ads_spend ? cur.gmv / cur.ads_spend : 0;

  const funnelData = [
    { name: 'Chốt', v: Number(cur.orders || 0) },
    { name: 'Thành công', v: Number(cur.orders_success || 0) },
  ];

  return (
    <>
      <h2 className="h2">Tổng quan — Viễn Chí Bảo (Sapo × Ads)</h2>
      <p className="sub">Doanh thu kỳ · So kỳ trước {data.range.prevFrom} → {data.range.prevTo}</p>

      <div className="cards">
        <Card k="GMV (doanh thu gộp)" v={fmtMoney(cur.gmv)} d={delta(cur.gmv, prev.gmv)} />
        <Card k="NMV (doanh thu thuần)" v={fmtMoney(cur.nmv)} d={delta(cur.nmv, prev.nmv)} />
        <Card k="Số đơn chốt" v={fmtN(cur.orders)} d={delta(cur.orders, prev.orders)} />
      </div>
      <div className="cards">
        <Card k="Đơn thành công" v={fmtN(cur.orders_success)} d={delta(cur.orders_success, prev.orders_success)} />
        <Card k="Ads chi tiêu" v={fmtMoney(cur.ads_spend)} d={delta(cur.ads_spend, prev.ads_spend)} />
        <Card k="ROAS" v={roas ? roas.toFixed(2) + 'x' : '—'} d={null} />
      </div>

      <div className="grid2">
        <div className="panel">
          <h3>Phễu Chốt → Thành công ({succRate.toFixed(1)}% TC · {cancRate.toFixed(1)}% huỷ)</h3>
          <ResponsiveContainer width="100%" height={200}>
            <BarChart data={funnelData} layout="vertical" margin={{ left: 40 }}>
              <XAxis type="number" hide />
              <YAxis type="category" dataKey="name" stroke="#8b94a8" />
              <Tooltip contentStyle={{ background: '#1e2538', border: '1px solid #2a3147' }} />
              <Bar dataKey="v" fill="#7c5cff" radius={[0, 6, 6, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>

        <div className="panel">
          <h3>DT theo kênh</h3>
          <ResponsiveContainer width="100%" height={200}>
            <PieChart>
              <Pie data={(data.kenh || []).slice(0, 6)} dataKey="gmv" nameKey="ten_kenh" outerRadius={75}>
                {(data.kenh || []).slice(0, 6).map((_, i) => <Cell key={i} fill={C[i % C.length]} />)}
              </Pie>
              <Tooltip formatter={v => fmtMoney(v)} contentStyle={{ background: '#1e2538', border: '1px solid #2a3147' }} />
            </PieChart>
          </ResponsiveContainer>
        </div>
      </div>

      <div className="panel">
        <h3>DT theo ngày</h3>
        <ResponsiveContainer width="100%" height={240}>
          <LineChart data={data.heatmap || []}>
            <CartesianGrid strokeDasharray="3 3" stroke="#2a3147" />
            <XAxis dataKey="d" stroke="#8b94a8" />
            <YAxis stroke="#8b94a8" tickFormatter={fmtMoney} />
            <Tooltip formatter={v => fmtMoney(v)} contentStyle={{ background: '#1e2538', border: '1px solid #2a3147' }} />
            <Line type="monotone" dataKey="gmv" stroke="#7c5cff" strokeWidth={2} dot={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </>
  );
}
