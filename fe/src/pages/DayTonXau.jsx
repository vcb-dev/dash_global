import { memo, useEffect, useMemo, useState } from 'react';
import { useApi } from '../lib/useApi';
import { fmt } from '../lib/format';
import DataTable from '../components/DataTable';
import Kpi from '../components/Kpi';

const Ico = {
  tag: (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <path d="M20 12 12 4H5v7l8 8 7-7z" />
      <circle cx="8.5" cy="8.5" r="1.2" />
    </svg>
  ),
  ok: (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <circle cx="12" cy="12" r="9" />
      <path d="m8.5 12.5 2.5 2.5 4.5-5" />
    </svg>
  ),
  warn: (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <path d="M12 3 2 20h20L12 3z" />
      <path d="M12 10v4M12 17h.01" />
    </svg>
  ),
  money: (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v10M9.5 9.5c.8-1 4.5-1.5 4.5 1s-3 1.8-3 2.8 2.8 1.5 4 0" />
    </svg>
  ),
};

function khoShort(kho) {
  return String(kho || '').replace(/^KHO\s+/i, '') || '—';
}

function kyShort(ky) {
  const s = String(ky || '');
  if (!s) return '—';
  return s.replace(/^\d+\.\s*/, '');
}

function badgeDay(status) {
  const s = status || '';
  if (s === 'Đã đẩy') return <span className="badge badge-ok">{s}</span>;
  return <span className="badge badge-warn">{s || '—'}</span>;
}

function heatStyle(rows, key, rgb) {
  const vals = (rows || []).map((r) => Number(r[key]) || 0);
  const min = vals.length ? Math.min(...vals) : 0;
  const max = vals.length ? Math.max(...vals) : 0;
  const span = max - min || 1;
  const [r, g, b] = rgb;
  return (row) => {
    const t = ((Number(row[key]) || 0) - min) / span;
    const a = 0.08 + t * 0.42;
    return { background: `rgba(${r},${g},${b},${a})` };
  };
}

function DayTonXau({ filters, onSnapChange, onStatusChange }) {
  const { data, error, loading } = useApi('/api/day-ton-xau', filters);
  const [hoverKho, setHoverKho] = useState(null);
  const [lockedKho, setLockedKho] = useState(null);

  const rows = data?.rows || [];
  const byKho = data?.byKho || [];
  const activeKho =
    filters.kho && filters.kho !== 'All' ? filters.kho : lockedKho || hoverKho;
  const visibleRows = useMemo(
    () => (activeKho ? rows.filter((r) => r.kho === activeKho) : rows),
    [rows, activeKho]
  );
  const selSummary = useMemo(() => {
    const so_ma = visibleRows.length;
    const so_ma_da_day = visibleRows.filter((r) => r.trang_thai_day === 'Đã đẩy').length;
    return {
      so_ma,
      so_ma_da_day,
      ton_luc_chot: visibleRows.reduce((s, r) => s + (Number(r.ton_luc_chot) || 0), 0),
      gt_luc_chot: visibleRows.reduce((s, r) => s + (Number(r.gt_luc_chot) || 0), 0),
      don_chot: visibleRows.reduce((s, r) => s + (Number(r.don_chot) || 0), 0),
      dt_sau_chot: visibleRows.reduce((s, r) => s + (Number(r.dt_sau_chot) || 0), 0),
      ton_hien_tai: visibleRows.reduce((s, r) => s + (Number(r.ton_hien_tai) || 0), 0),
      sl_giam_ton: visibleRows.reduce((s, r) => s + (Number(r.sl_giam_ton) || 0), 0),
    };
  }, [visibleRows]);
  const gtHeat = useMemo(() => heatStyle(visibleRows, 'gt_luc_chot', [245, 158, 11]), [visibleRows]);
  const dtHeat = useMemo(() => heatStyle(visibleRows, 'dt_sau_chot', [34, 197, 94]), [visibleRows]);

  useEffect(() => {
    if (data?.snap && !filters.ngay_snapshot && onSnapChange) onSnapChange(data.snap);
  }, [data?.snap, filters.ngay_snapshot, onSnapChange]);

  useEffect(() => {
    setHoverKho(null);
    setLockedKho(null);
  }, [data?.snap, filters.kho]);

  if (error && !data) return <div className="error">{error}</div>;
  if (!data) return <div className="loading">Đang tải…</div>;

  const status = filters.trang_thai_day || 'All';
  const baseK = data.kpi || {};
  const k =
    status !== 'All'
      ? (() => {
          const so_ma = rows.length;
          const so_ma_da_day = rows.filter((r) => r.trang_thai_day === 'Đã đẩy').length;
          return {
            ...baseK,
            so_ma,
            so_ma_da_day,
            so_ma_chua_day: so_ma - so_ma_da_day,
            ton_luc_chot: rows.reduce((s, r) => s + (Number(r.ton_luc_chot) || 0), 0),
            gt_luc_chot: rows.reduce((s, r) => s + (Number(r.gt_luc_chot) || 0), 0),
            don_chot: rows.reduce((s, r) => s + (Number(r.don_chot) || 0), 0),
            dt_sau_chot: rows.reduce((s, r) => s + (Number(r.dt_sau_chot) || 0), 0),
            ton_hien_tai: rows.reduce((s, r) => s + (Number(r.ton_hien_tai) || 0), 0),
            ty_le_day: so_ma ? so_ma_da_day / so_ma : null,
          };
        })()
      : baseK;
  const snap = data.snap || filters.ngay_snapshot || '';
  const tyLe = k.ty_le_day != null ? Number(k.ty_le_day) : null;
  const tyLePct = tyLe != null ? Math.round(tyLe * 100) : 0;

  if (!data.kpi && data.note) {
    return (
      <div className="dtx-page page-stack">
        <div className="card">
          <p className="muted" style={{ margin: 0 }}>
            {data.note}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className={`dtx-page page-stack${loading ? ' is-loading' : ''}`}>
      <div className="dtx-toolbar">
        <label className="dtx-field">
          <span>Kỳ chốt</span>
          <select value={snap} onChange={(e) => onSnapChange?.(e.target.value)}>
            {(data.snapshots || []).length ? (
              (data.snapshots || []).map((s) => {
                const ky = s.ky_trong_thang ? ` · ${kyShort(s.ky_trong_thang)}` : '';
                return (
                  <option key={s.ngay_snapshot} value={s.ngay_snapshot}>
                    {s.ngay_snapshot}
                    {ky} · {fmt.num(s.so_ma_da_day)}/{fmt.num(s.so_ma)} đẩy
                  </option>
                );
              })
            ) : (
              <option value="">—</option>
            )}
          </select>
        </label>
        <div className="dtx-field">
          <span>Trạng thái</span>
          <div className="seg">
            {[
              ['All', 'Tất cả'],
              ['Đã đẩy', 'Đã đẩy'],
              ['Chưa đẩy', 'Chưa đẩy'],
            ].map(([v, lab]) => (
              <button
                key={v}
                type="button"
                className={`seg-btn${status === v ? ' on' : ''}`}
                onClick={() => onStatusChange?.(v)}
              >
                {lab}
              </button>
            ))}
          </div>
        </div>
        <div className="dtx-toolbar-meta muted">
          {k.ky_trong_thang ? <span>{kyShort(k.ky_trong_thang)}</span> : null}
          {k.ngay_kiem_tra ? <span>Đo tới {k.ngay_kiem_tra}</span> : null}
        </div>
      </div>

      <div className="kpi-row kpi-row-4">
        <Kpi label="Số mã cohort" icon={Ico.tag} value={fmt.num(k.so_ma)} tip="SPU × kho trong kỳ chốt tồn xấu." />
        <Kpi
          label="Đã đẩy"
          icon={Ico.ok}
          tone="ok"
          value={fmt.num(k.so_ma_da_day)}
          sub={
            <span className="dtx-rate">
              <span className="dtx-rate-bar" style={{ '--pct': `${tyLePct}%` }} />
              <span>{fmt.pct(tyLe)}</span>
            </span>
          }
        />
        <Kpi
          label="Chưa đẩy"
          icon={Ico.warn}
          tone="warn"
          value={fmt.num(k.so_ma_chua_day)}
          sub={k.so_ma && tyLe != null ? `${fmt.pct(1 - tyLe)} cohort` : undefined}
        />
        <Kpi
          label="DT sau chốt"
          icon={Ico.money}
          value={fmt.money(k.dt_sau_chot)}
          sub={`${fmt.num(k.don_chot)} đơn · tồn chốt ${fmt.num(k.ton_luc_chot)} · GT ${fmt.money(k.gt_luc_chot)}`}
        />
      </div>

      {byKho.length > 0 ? (
        <div className="dtx-kho-grid">
          {byKho.map((r) => {
            const rate = r.so_ma ? (Number(r.so_ma_da_day) || 0) / Number(r.so_ma) : 0;
            const isSel = activeKho === r.kho;
            const isLocked = lockedKho === r.kho;
            return (
              <button
                key={r.kho}
                type="button"
                className={`dtx-kho-card is-interactive${isSel ? ' is-active' : ''}${isLocked ? ' is-locked' : ''}`}
                onMouseEnter={() => {
                  if (!lockedKho && (!filters.kho || filters.kho === 'All')) setHoverKho(r.kho);
                }}
                onFocus={() => {
                  if (!lockedKho && (!filters.kho || filters.kho === 'All')) setHoverKho(r.kho);
                }}
                onClick={() => {
                  if (filters.kho && filters.kho !== 'All') return;
                  setLockedKho((cur) => {
                    const next = cur === r.kho ? null : r.kho;
                    if (!next) setHoverKho(null);
                    return next;
                  });
                }}
              >
                <div className="dtx-kho-head">
                  <strong>{khoShort(r.kho)}</strong>
                  <span className="muted">{fmt.pct(rate)} đẩy</span>
                </div>
                <div className="dtx-kho-metrics">
                  <div>
                    <b>{fmt.num(r.so_ma)}</b>
                    <span>mã</span>
                  </div>
                  <div>
                    <b>{fmt.num(r.ton_luc_chot)}</b>
                    <span>tồn chốt</span>
                  </div>
                  <div>
                    <b className="ok">{fmt.num(r.so_ma_da_day)}</b>
                    <span>đã đẩy</span>
                  </div>
                  <div>
                    <b>{fmt.num(r.ton_hien_tai)}</b>
                    <span>tồn HT</span>
                  </div>
                  <div>
                    <b>{fmt.money(r.dt_sau_chot)}</b>
                    <span>doanh thu</span>
                  </div>
                </div>
                <div className="dtx-kho-bar">
                  <i style={{ width: `${Math.round(rate * 100)}%` }} />
                </div>
              </button>
            );
          })}
        </div>
      ) : null}

      <div className="card table-card dtx-detail">
        <div className="table-card-head dtx-detail-head">
          <div className="dtx-detail-title">
            <h2>
              Chi tiết cohort{activeKho ? ` · ${khoShort(activeKho)}` : ''}
            </h2>
            <span className="muted dtx-table-count">{fmt.num(visibleRows.length)} mã</span>
            {activeKho && (!filters.kho || filters.kho === 'All') ? (
              <button
                type="button"
                className="dtx-clear-kho"
                onClick={() => {
                  setLockedKho(null);
                  setHoverKho(null);
                }}
              >
                Tất cả kho ×
              </button>
            ) : null}
          </div>
          <div className="dtx-detail-stats">
            <span>
              Tồn kỳ chốt: <b>{fmt.num(selSummary.ton_luc_chot)}</b> ({fmt.money(selSummary.gt_luc_chot)})
            </span>
            <span>
              Tồn HT: <b>{fmt.num(selSummary.ton_hien_tai)}</b>
            </span>
            <span>
              Đang đẩy:{' '}
              <b className="ok">
                {fmt.num(selSummary.so_ma_da_day)}/{fmt.num(selSummary.so_ma)}
              </b>{' '}
              mã · giảm <b>{fmt.num(selSummary.sl_giam_ton)}</b> · <b>{fmt.num(selSummary.don_chot)}</b> đơn
            </span>
            <span>
              Doanh thu: <b>{fmt.moneyFull(selSummary.dt_sau_chot)}</b>
            </span>
          </div>
        </div>
        <DataTable
          searchPlaceholder="Tìm SPU / tên…"
          wrapClassName="dtx-table"
          rows={visibleRows}
          columns={[
            {
              key: 'spu_key',
              label: 'SPU',
              search: true,
              searchValue: (r) => `${r.spu_key || ''} ${r.ten_san_pham || ''}`,
            },
            { key: 'ten_san_pham', label: 'Tên sản phẩm' },
            { key: 'kho', label: 'Kho', render: (r) => khoShort(r.kho) },
            {
              key: 'trang_thai_day',
              label: 'TT',
              render: (r) => badgeDay(r.trang_thai_day),
            },
            {
              key: 'ton_luc_chot',
              label: 'Tồn chốt',
              className: 'num',
              sort: true,
              sortValue: (r) => r.ton_luc_chot,
              render: (r) => fmt.num(r.ton_luc_chot),
            },
            {
              key: 'gt_luc_chot',
              label: 'GT chốt',
              className: 'num heat-cell',
              sort: true,
              sortValue: (r) => r.gt_luc_chot,
              cellStyle: gtHeat,
              render: (r) => fmt.moneyFull(r.gt_luc_chot),
            },
            {
              key: 'don_chot',
              label: 'Đơn TD',
              className: 'num',
              sort: true,
              sortValue: (r) => r.don_chot,
              render: (r) => fmt.num(r.don_chot),
            },
            {
              key: 'dt_sau_chot',
              label: 'DT sau',
              className: 'num heat-cell',
              sort: true,
              sortValue: (r) => r.dt_sau_chot,
              cellStyle: dtHeat,
              render: (r) => fmt.moneyFull(r.dt_sau_chot),
            },
            {
              key: 'ton_hien_tai',
              label: 'Tồn HT',
              className: 'num',
              sort: true,
              sortValue: (r) => r.ton_hien_tai,
              render: (r) => fmt.num(r.ton_hien_tai),
            },
            {
              key: 'sl_giam_ton',
              label: 'Giảm',
              className: 'num',
              sort: true,
              sortValue: (r) => r.sl_giam_ton,
              render: (r) => fmt.num(r.sl_giam_ton),
            },
          ]}
          footer={[
            { colSpan: 4, content: `Tổng (${fmt.num(selSummary.so_ma)} mã · đẩy ${fmt.num(selSummary.so_ma_da_day)})` },
            { className: 'num', content: fmt.num(selSummary.ton_luc_chot) },
            { className: 'num', content: fmt.moneyFull(selSummary.gt_luc_chot) },
            { className: 'num', content: fmt.num(selSummary.don_chot) },
            { className: 'num', content: fmt.moneyFull(selSummary.dt_sau_chot) },
            { className: 'num', content: fmt.num(selSummary.ton_hien_tai) },
            { className: 'num', content: fmt.num(selSummary.sl_giam_ton) },
          ]}
        />
      </div>
    </div>
  );
}

export default memo(DayTonXau);
