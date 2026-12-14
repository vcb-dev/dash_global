import { useMemo } from 'react';
import { useSmartbi } from '../lib/useSmartbi';
import { fmt } from '../lib/format';

const MONTHS = ['01','02','03','04','05','06','07','08','09','10','11','12'];

function fmtTr(v) {
  const n = Number(v) || 0;
  const abs = Math.abs(n);
  if (abs >= 1e9) return `${(n / 1e9).toFixed(1)} tỷ`;
  if (abs >= 1e6) return `${Math.round(n / 1e6)}tr`;
  if (abs >= 1e3) return `${Math.round(n / 1e3)}k`;
  return String(Math.round(n));
}

function pct(a, b) {
  if (!b) return 0;
  return (a - b) / b;
}

// === 1. Δ DT theo kênh — horizontal bars +/- ===
function ChannelDeltaChart({ from, to }) {
  const { data, error, loading } = useSmartbi('/api/where', { from, to });
  const rows = useMemo(() => {
    if (!data) return [];
    const cur = data.current || [], prev = data.previous || [];
    const prevMap = new Map();
    prev.forEach((r) => {
      const k = r.ten_kenh || '—';
      prevMap.set(k, (prevMap.get(k) || 0) + (Number(r.gmv) || 0));
    });
    const curMap = new Map();
    cur.forEach((r) => {
      const k = r.ten_kenh || '—';
      curMap.set(k, (curMap.get(k) || 0) + (Number(r.gmv) || 0));
    });
    const keys = new Set([...curMap.keys(), ...prevMap.keys()]);
    const out = [];
    keys.forEach((k) => {
      const c = curMap.get(k) || 0;
      const p = prevMap.get(k) || 0;
      out.push({ kenh: k, dt: c, delta: c - p });
    });
    return out.sort((a, b) => a.delta - b.delta);
  }, [data]);

  const maxAbs = Math.max(1, ...rows.map((r) => Math.abs(r.delta)));

  if (loading) return <div className="sbi-loading">Đang tải…</div>;
  if (error) return <div className="sbi-offline">SmartBI offline — chạy <code>smartbi/be</code> trước</div>;
  if (!rows.length) return <div className="muted">Không có dữ liệu kênh.</div>;

  return (
    <div className="sbi-channel-list">
      {rows.map((r) => {
        const neg = r.delta < 0;
        const w = (Math.abs(r.delta) / maxAbs) * 48;
        return (
          <div key={r.kenh} className="sbi-channel-row">
            <div className="sbi-channel-name">{r.kenh}</div>
            <div className="sbi-channel-bar-wrap">
              <div className="sbi-channel-bar-center" />
              {neg ? (
                <div className="sbi-channel-bar neg" style={{ width: `${w}%`, right: '50%' }} />
              ) : (
                <div className="sbi-channel-bar pos" style={{ width: `${w}%`, left: '50%' }} />
              )}
              <div className={`sbi-channel-val ${neg ? 'neg' : 'pos'}`} style={neg ? { right: `${52 + w}%` } : { left: `${52 + w}%` }}>
                {neg ? '' : '+'}{fmtTr(r.delta)}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

// === 2. Heatmap tháng × ngày ===
function HeatmapChart({ from, to }) {
  const { data, error, loading } = useSmartbi('/api/overview', { from, to });
  const grid = useMemo(() => {
    if (!data?.heatmap) return null;
    const byDay = new Map();
    data.heatmap.forEach((r) => {
      const d = String(r.d || '').slice(0, 10);
      byDay.set(d, Number(r.gmv) || 0);
    });
    const monthsPresent = new Set();
    byDay.forEach((_, k) => monthsPresent.add(k.slice(0, 7)));
    const monthList = [...monthsPresent].sort();
    // compute avg per (dayOfMonth) across prior months to detect anomaly
    const avgByDom = new Map();
    const cntByDom = new Map();
    byDay.forEach((v, k) => {
      const dom = Number(k.slice(8, 10));
      avgByDom.set(dom, (avgByDom.get(dom) || 0) + v);
      cntByDom.set(dom, (cntByDom.get(dom) || 0) + 1);
    });
    avgByDom.forEach((v, k) => avgByDom.set(k, v / cntByDom.get(k)));
    const vals = [...byDay.values()];
    const vmax = Math.max(1, ...vals);
    return { byDay, monthList, avgByDom, vmax };
  }, [data]);

  if (loading) return <div className="sbi-loading">Đang tải…</div>;
  if (error) return <div className="sbi-offline">SmartBI offline</div>;
  if (!grid) return <div className="muted">Không có dữ liệu.</div>;

  return (
    <div>
      <div className="sbi-heat">
        <div className="sbi-heat-head">
          <span />
          {[1, 5, 10, 15, 20, 25, 30].map((d) => <span key={d} style={{ gridColumn: d }}>{d}</span>)}
        </div>
        {grid.monthList.map((m) => (
          <div key={m} className="sbi-heat-row">
            <span className="sbi-heat-mo">{m.slice(5, 7)}</span>
            {Array.from({ length: 31 }).map((_, i) => {
              const dom = i + 1;
              const key = `${m}-${String(dom).padStart(2, '0')}`;
              const v = grid.byDay.get(key);
              if (v == null) return <span key={dom} className="sbi-heat-cell empty" />;
              const alpha = Math.max(0.1, Math.min(1, v / grid.vmax));
              const avg = grid.avgByDom.get(dom) || 0;
              const anomaly = avg > 0 && v < avg * 0.7;
              const cls = anomaly ? 'anomaly' : '';
              return (
                <span
                  key={dom}
                  className={`sbi-heat-cell ${cls}`}
                  style={!anomaly ? { background: `rgba(91,76,219,${alpha})` } : undefined}
                  title={`${key}: ${fmt.moneyFull ? fmt.moneyFull(v) : fmtTr(v)}`}
                />
              );
            })}
          </div>
        ))}
      </div>
      <p className="muted sbi-heat-note">Ô đỏ = giảm bất thường vs TB cùng ngày tháng trước</p>
    </div>
  );
}

// === 3. Treemap SPU — ô = DT, màu = Δ% ===
function TreemapSpu({ from, to }) {
  const { data, error, loading } = useSmartbi('/api/which', { from, to });
  const rows = useMemo(() => {
    if (!data) return { top: [], others: 0, pulled: [], boosted: [] };
    const cur = data.current || [], prev = data.previous || [];
    const prevMap = new Map(prev.map((r) => [r.sku, Number(r.gmv) || 0]));
    const items = cur.map((r) => {
      const c = Number(r.gmv) || 0;
      const p = prevMap.get(r.sku) || 0;
      return { sku: r.sku, name: r.name || r.sku, dt: c, delta: c - p, delta_pct: pct(c, p) };
    }).sort((a, b) => b.dt - a.dt);
    const top = items.slice(0, 6);
    const others = items.slice(6).reduce((s, r) => s + r.dt, 0);
    const pulled = [...items].filter((r) => r.delta < 0).sort((a, b) => a.delta - b.delta).slice(0, 5);
    const boosted = [...items].filter((r) => r.delta > 0).sort((a, b) => b.delta - a.delta).slice(0, 5);
    return { top, others, pulled, boosted };
  }, [data]);

  if (loading) return <div className="sbi-loading">Đang tải…</div>;
  if (error) return <div className="sbi-offline">SmartBI offline</div>;
  if (!rows.top.length) return <div className="muted">Không có SPU nào trong kỳ.</div>;

  const total = rows.top.reduce((s, r) => s + r.dt, 0) + rows.others;

  function toneClass(p) {
    if (p <= -0.2) return 'tone-strong-down';
    if (p < 0) return 'tone-down';
    if (p >= 0.2) return 'tone-strong-up';
    if (p > 0) return 'tone-up';
    return 'tone-flat';
  }

  return (
    <div className="sbi-tree-wrap">
      <div className="sbi-tree">
        <div className="sbi-tree-grid">
          {rows.top.map((r) => {
            const pctW = (r.dt / total) * 100;
            return (
              <div
                key={r.sku}
                className={`sbi-tree-cell ${toneClass(r.delta_pct)}`}
                style={{ flex: `${Math.max(0.05, r.dt / total)}` }}
                title={`${r.name} · DT ${fmtTr(r.dt)} · Δ ${fmt.pct ? fmt.pct(r.delta_pct) : (r.delta_pct * 100).toFixed(0) + '%'}`}
              >
                <div className="sbi-tree-sku">{r.sku}</div>
                <div className="sbi-tree-pct">{r.delta_pct >= 0 ? '+' : ''}{(r.delta_pct * 100).toFixed(0)}%</div>
                <div className="sbi-tree-dt">{fmtTr(r.dt)}</div>
              </div>
            );
          })}
          <div className="sbi-tree-cell tone-muted" style={{ flex: Math.max(0.1, rows.others / total) }}>
            <div className="sbi-tree-sku">Phần còn lại</div>
            <div className="sbi-tree-dt muted">{fmtTr(rows.others)}</div>
          </div>
        </div>
      </div>
      <div className="sbi-tree-side">
        <div className="sbi-tree-side-block">
          <h4>Top 5 kéo giảm</h4>
          {rows.pulled.map((r) => (
            <div key={r.sku} className="sbi-tree-side-row">
              <span className="sku">{r.sku}</span>
              <span className="neg">{fmtTr(r.delta)}</span>
            </div>
          ))}
          {!rows.pulled.length ? <div className="muted sbi-side-empty">—</div> : null}
        </div>
        <div className="sbi-tree-side-block">
          <h4>Top 5 bù đắp</h4>
          {rows.boosted.map((r) => (
            <div key={r.sku} className="sbi-tree-side-row">
              <span className="sku">{r.sku}</span>
              <span className="pos">+{fmtTr(r.delta)}</span>
            </div>
          ))}
          {!rows.boosted.length ? <div className="muted sbi-side-empty">—</div> : null}
        </div>
      </div>
    </div>
  );
}

// === 4. Ads/Traffic ===
function AdsTrafficCard({ from, to }) {
  const { data, error, loading } = useSmartbi('/api/overview', { from, to });
  const info = useMemo(() => {
    if (!data) return null;
    const cur = data.current || {}, prev = data.previous || {};
    const adsNow = Number(cur.ads_spend) || 0;
    const adsPrev = Number(prev.ads_spend) || 0;
    const ordersNow = Number(cur.orders) || 0;
    const ordersPrev = Number(prev.orders) || 0;
    const adsDelta = pct(adsNow, adsPrev);
    const ordersDelta = pct(ordersNow, ordersPrev);
    const verdict = adsDelta < -0.1 ? { tone: 'danger', text: 'Chi ads giảm mạnh' } :
                    ordersDelta < -0.1 && adsDelta > -0.05 ? { tone: 'warn', text: 'Ads ổn, đơn giảm — không phải do ads' } :
                    { tone: 'ok', text: 'Bình thường' };
    const series = (data.heatmap || []).map((r) => ({ d: r.d, gmv: Number(r.gmv) || 0 }));
    return { adsNow, adsPrev, ordersNow, ordersPrev, adsDelta, ordersDelta, verdict, series };
  }, [data]);

  if (loading) return <div className="sbi-loading">Đang tải…</div>;
  if (error) return <div className="sbi-offline">SmartBI offline</div>;
  if (!info) return <div className="muted">Không có dữ liệu ads.</div>;

  const vmax = Math.max(1, ...info.series.map((r) => r.gmv));
  return (
    <div className="sbi-ads">
      <div className={`sbi-ads-head tone-${info.verdict.tone}`}>
        <span className="sbi-ads-dot" /> {info.verdict.text}
      </div>
      <div className="sbi-ads-meta">
        <div>Chi ads kỳ này: <b>{fmtTr(info.adsNow)}</b> ({info.adsDelta >= 0 ? '+' : ''}{(info.adsDelta * 100).toFixed(0)}%)</div>
        <div>Số đơn: <b>{fmt.num(info.ordersNow)}</b> ({info.ordersDelta >= 0 ? '+' : ''}{(info.ordersDelta * 100).toFixed(0)}%)</div>
      </div>
      <svg className="sbi-ads-chart" viewBox="0 0 300 80" preserveAspectRatio="none">
        <polyline
          fill="none" stroke="#3b82f6" strokeWidth="1.5"
          points={info.series.map((r, i) => `${(i / Math.max(1, info.series.length - 1)) * 300},${80 - (r.gmv / vmax) * 70}`).join(' ')}
        />
      </svg>
      <div className="sbi-ads-footer muted">DT theo ngày (nguồn: SmartBI)</div>
    </div>
  );
}

// === 5. Funnel conversion ===
function FunnelCard({ from, to }) {
  const { data, error, loading } = useSmartbi('/api/overview', { from, to });
  const info = useMemo(() => {
    if (!data) return null;
    const cur = data.current || {};
    const orders = Number(cur.orders) || 0;
    const success = Number(cur.orders_success) || 0;
    const cancelled = Number(cur.cancelled) || 0;
    return {
      orders, success, cancelled,
      reach: orders, // proxy
      cart: orders - cancelled,
      done: success,
    };
  }, [data]);

  if (loading) return <div className="sbi-loading">Đang tải…</div>;
  if (error) return <div className="sbi-offline">SmartBI offline</div>;
  if (!info) return <div className="muted">Không có dữ liệu funnel.</div>;

  const max = Math.max(1, info.reach);
  const steps = [
    { lab: 'Đơn tạo', v: info.reach, pct: 1 },
    { lab: 'Chưa huỷ', v: info.cart, pct: info.cart / max },
    { lab: 'Giao TC', v: info.done, pct: info.done / max },
  ];
  return (
    <div className="sbi-funnel">
      <div className="sbi-funnel-head"><span className="sbi-ads-dot warn" /> Có tín hiệu nhẹ</div>
      <div className="sbi-funnel-steps">
        {steps.map((s, i) => (
          <div key={s.lab} className="sbi-funnel-step" style={{ width: `${Math.max(12, s.pct * 100)}%` }}>
            <span className="sbi-funnel-lab">{s.lab} {fmt.num(s.v)} ({(s.pct * 100).toFixed(1)}%)</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function SmartbiSection({ from, to, enabled = true }) {
  if (!enabled) return null;
  return (
    <div className="sbi-section page-stack">
      <div className="card sbi-channel-card">
        <h2>Δ DT so kỳ trước — theo kênh</h2>
        <p className="muted sbi-card-hint">Kênh nào kéo doanh thu đi xuống / bù đắp</p>
        <ChannelDeltaChart from={from} to={to} />
      </div>
      <div className="grid-2 sbi-row">
        <div className="card">
          <h2>Heatmap DT — Tháng × Ngày</h2>
          <HeatmapChart from={from} to={to} />
        </div>
        <div className="card sbi-tree-card">
          <h2>Treemap SPU — ô theo DT, màu theo Δ%</h2>
          <TreemapSpu from={from} to={to} />
        </div>
      </div>
      <div className="grid-2 sbi-row">
        <div className="card">
          <h2>② Ads / Traffic</h2>
          <AdsTrafficCard from={from} to={to} />
        </div>
        <div className="card">
          <h2>③ Tỉ lệ chuyển đổi</h2>
          <FunnelCard from={from} to={to} />
        </div>
      </div>
    </div>
  );
}
