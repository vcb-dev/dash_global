import { memo, useEffect, useMemo, useState } from 'react';
import { useApi } from '../lib/useApi';
import { fmt } from '../lib/format';
import DataTable from '../components/DataTable';
import Kpi from '../components/Kpi';
import PageLoading, { RefetchOverlay } from '../components/PageLoading';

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

function badgeDay(row) {
  const s = row?.trang_thai_day || '';
  const xh = Number(row?.sl_xuat_huy) || 0;
  if (s === 'Đã đẩy') return <span className="badge badge-ok">{s}</span>;
  if (xh > 0) {
    return (
      <span
        className="badge badge-muted"
        title={`Xuất hủy ${fmt.num(xh)} SP — không tính bán/doanh thu đẩy`}
      >
        Xuất hủy
      </span>
    );
  }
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

function DayTonXau({ filters, project, onSnapChange, onStatusChange }) {
  const { data, error, loading, refreshing } = useApi('/api/day-ton-xau', filters);
  const [hoverKho, setHoverKho] = useState(null);
  const [lockedKho, setLockedKho] = useState(null);

  const isVn = project === 'vietnam';
  const perKho = data?.perKho !== false;
  const rows = data?.rows || [];
  const byKho = perKho ? data?.byKho || [] : [];
  const activeKho =
    filters.kho && filters.kho !== 'All'
      ? filters.kho
      : perKho
        ? lockedKho || hoverKho
        : null;
  const visibleRows = useMemo(
    () => (perKho && activeKho ? rows.filter((r) => r.kho === activeKho) : rows),
    [perKho, rows, activeKho]
  );
  const selSummary = useMemo(() => {
    const so_ma = visibleRows.length;
    const so_ma_da_day = visibleRows.filter((r) => r.trang_thai_day === 'Đã đẩy').length;
    const ton_luc_chot = visibleRows.reduce((s, r) => s + (Number(r.ton_luc_chot) || 0), 0);
    const sl_day_ban = visibleRows.reduce((s, r) => s + (Number(r.sl_day_ban) || 0), 0);
    return {
      so_ma,
      so_ma_da_day,
      ton_luc_chot,
      gt_luc_chot: visibleRows.reduce((s, r) => s + (Number(r.gt_luc_chot) || 0), 0),
      don_chot: visibleRows.reduce((s, r) => s + (Number(r.don_chot) || 0), 0),
      sl_ban_sau_chot: visibleRows.reduce((s, r) => s + (Number(r.sl_ban_sau_chot) || 0), 0),
      sl_day_ban,
      gt_da_day: visibleRows.reduce((s, r) => s + (Number(r.gt_da_day) || 0), 0),
      dt_sau_chot: visibleRows.reduce((s, r) => s + (Number(r.dt_sau_chot) || 0), 0),
      ton_hien_tai: visibleRows.reduce((s, r) => s + (Number(r.ton_hien_tai) || 0), 0),
      gt_hien_tai: visibleRows.reduce((s, r) => s + (Number(r.gt_hien_tai) || 0), 0),
      sl_giam_ton: visibleRows.reduce((s, r) => s + (Number(r.sl_giam_ton) || 0), 0),
    };
  }, [visibleRows]);
  const gtHeat = useMemo(() => heatStyle(visibleRows, 'gt_luc_chot', [245, 158, 11]), [visibleRows]);
  const dtHeat = useMemo(() => heatStyle(visibleRows, 'dt_sau_chot', [34, 197, 94]), [visibleRows]);

  useEffect(() => {
    setHoverKho(null);
    setLockedKho(null);
  }, [data?.snap, filters.kho]);

  if (error && !data) return <div className="error">{error}</div>;
  if (!data) {
    if (loading) return <PageLoading />;
    return <div className="loading">Không có dữ liệu.</div>;
  }

  const status = filters.trang_thai_day || 'All';
  const baseK = data.kpi || {};
  const k =
    status !== 'All'
      ? (() => {
          const so_ma = rows.length;
          const so_ma_da_day = rows.filter((r) => r.trang_thai_day === 'Đã đẩy').length;
          const ton_luc_chot = rows.reduce((s, r) => s + (Number(r.ton_luc_chot) || 0), 0);
          const sl_day_ban = rows.reduce((s, r) => s + (Number(r.sl_day_ban) || 0), 0);
          return {
            ...baseK,
            so_ma,
            so_ma_da_day,
            so_ma_chua_day: so_ma - so_ma_da_day,
            ton_luc_chot,
            gt_luc_chot: rows.reduce((s, r) => s + (Number(r.gt_luc_chot) || 0), 0),
            don_chot: rows.reduce((s, r) => s + (Number(r.don_chot) || 0), 0),
            sl_ban_sau_chot: rows.reduce((s, r) => s + (Number(r.sl_ban_sau_chot) || 0), 0),
            sl_xuat_huy: rows.reduce((s, r) => s + (Number(r.sl_xuat_huy) || 0), 0),
            sl_day_ban,
            gt_da_day: rows.reduce((s, r) => s + (Number(r.gt_da_day) || 0), 0),
            dt_sau_chot: rows.reduce((s, r) => s + (Number(r.dt_sau_chot) || 0), 0),
            ton_hien_tai: rows.reduce((s, r) => s + (Number(r.ton_hien_tai) || 0), 0),
            gt_hien_tai: rows.reduce((s, r) => s + (Number(r.gt_hien_tai) || 0), 0),
            sl_giam_ton: rows.reduce((s, r) => s + (Number(r.sl_giam_ton) || 0), 0),
            ty_le_day: so_ma ? so_ma_da_day / so_ma : null,
            ty_le_day_sl: ton_luc_chot ? sl_day_ban / ton_luc_chot : null,
          };
        })()
      : baseK;
  const snap = data.snap || filters.ngay_snapshot || '';
  const tyLe = k.ty_le_day != null ? Number(k.ty_le_day) : null;
  const tyLeSl = k.ty_le_day_sl != null ? Number(k.ty_le_day_sl) : null;
  const tyLePct = tyLe != null ? Math.round(tyLe * 100) : 0;
  const daysWin = k.days_window ?? data.daysWindow ?? 30;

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
    <div className="page-stack dtx-page page-refetch-host">
      <RefetchOverlay show={refreshing} />
      <div className="dtx-toolbar">
        <label className="dtx-field">
          <span>Kỳ chốt</span>
          <select
            value={snap}
            onChange={(e) => onSnapChange?.(e.target.value)}
          >
            {(data.snapshots || []).length ? (
              (data.snapshots || []).map((s) => {
                const tag = s.is_30d ? (data.snap30_du === false ? ' · sớm nhất có dữ liệu' : ' · 30 ngày trước') : s.ky_trong_thang ? ` · ${kyShort(s.ky_trong_thang)}` : '';
                const win = s.days_window != null ? ` · ${s.days_window}n` : '';
                const pushInfo =
                  s.so_ma != null && s.so_ma_da_day != null
                    ? ` · ${fmt.num(s.so_ma_da_day)}/${fmt.num(s.so_ma)} đẩy`
                    : s.so_ma != null
                      ? ` · ${fmt.num(s.so_ma)} mã`
                      : '';
                return (
                  <option key={s.ngay_snapshot} value={s.ngay_snapshot}>
                    {s.ngay_snapshot}
                    {tag}
                    {win}
                    {pushInfo}
                  </option>
                );
              })
            ) : (
              <option value="">—</option>
            )}
          </select>
        </label>
        {data.snap30 ? (
          <div className="dtx-field">
            <span>Mốc nhanh</span>
            <button
              type="button"
              className={`seg-btn dtx-30d-btn${snap === data.snap30 ? ' on' : ''}`}
              onClick={() => onSnapChange?.(data.snap30)}
            >
              {data.snap30_du === false ? 'Sớm nhất có dữ liệu' : '30 ngày trước'} ({data.snap30})
            </button>
          </div>
        ) : null}
        <div className="dtx-field">
          <span>Trạng thái</span>
          <div className="seg">
            {[
              ['All', 'Tất cả'],
              ['Đã đẩy', 'Đã đẩy'],
              ['Chưa đẩy', 'Chưa đẩy'],
              ...(isVn ? [['Xuất hủy', 'Xuất hủy']] : []),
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
          {snap && k.ngay_kiem_tra ? (
            <span>
              Chốt <b>{snap}</b> → <b>{k.ngay_kiem_tra}</b> ({daysWin} ngày)
            </span>
          ) : null}
        </div>
      </div>

      <div className="kpi-row kpi-row-4">
        <Kpi
          label={`Tồn xấu chốt (${snap || '—'})`}
          icon={Ico.tag}
          value={`${fmt.num(k.so_ma)} mã`}
          sub={`Tồn chốt ${fmt.num(k.ton_luc_chot)} SP · GT ${fmt.money(k.gt_luc_chot)}`}
          tip="Từng dòng SPU × kho: tồn > 0 tại ngày chốt và không bán trong cửa sổ phân khúc (30n, hoặc 60n nếu kho chế tác + tên (CHẾ TÁC))."
        />
        <Kpi
          label="Đã đẩy (bán sau chốt)"
          icon={Ico.ok}
          tone="ok"
          value={`${fmt.num(k.so_ma_da_day)} mã`}
          sub={
            <span className="dtx-rate">
              <span className="dtx-rate-bar" style={{ '--pct': `${tyLePct}%` }} />
              <span>
                {fmt.pct(tyLe)} mã · {fmt.pct(tyLeSl)} SL ({fmt.num(k.sl_day_ban)}/{fmt.num(k.ton_luc_chot)})
              </span>
            </span>
          }
        />
        <Kpi
          label="Chưa đẩy · Tồn cuối kỳ"
          icon={Ico.warn}
          tone="warn"
          value={`${fmt.num(k.so_ma_chua_day)} mã`}
          sub={`Còn ${fmt.num(k.ton_hien_tai)} SP (${fmt.money(k.gt_hien_tai)}) · Giảm ${fmt.num(k.sl_giam_ton)} SP${k.sl_xuat_huy ? ` (XH ${fmt.num(k.sl_xuat_huy)})` : ''}`}
        />
        <Kpi
          label={`DT đẩy tồn (${daysWin} ngày)`}
          icon={Ico.money}
          value={fmt.money(k.dt_sau_chot)}
          sub={`${fmt.num(k.don_chot)} đơn · ${fmt.num(k.sl_ban_sau_chot)} SP bán · GT đẩy ${fmt.money(k.gt_da_day)}`}
        />
      </div>

      {!perKho ? (
        <a className="card dtx-dvkd-link" href="#dvkd">
          <strong>Team nào đã đẩy được tồn xấu?</strong>
          <span className="muted">
            {' '}Xem SL, số mã và doanh thu tồn xấu bán được theo từng đơn vị K1–K5 → trang Đơn vị kinh doanh
          </span>
        </a>
      ) : null}

      {perKho && byKho.length > 0 ? (
        <div className="dtx-kho-grid">
          {byKho.map((r) => {
            const rate = r.so_ma ? (Number(r.so_ma_da_day) || 0) / Number(r.so_ma) : 0;
            const rateSl = r.ton_luc_chot ? (Number(r.sl_day_ban) || 0) / Number(r.ton_luc_chot) : 0;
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
                  <span className="muted">
                    {fmt.pct(rate)} mã · {fmt.pct(rateSl)} SL
                  </span>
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
                    <b>{fmt.num(r.ton_hien_tai)}</b>
                    <span>tồn CK</span>
                  </div>
                  <div>
                    <b className="ok">{fmt.num(r.so_ma_da_day)}</b>
                    <span>mã đẩy</span>
                  </div>
                  <div>
                    <b className="ok">{fmt.num(r.sl_ban_sau_chot)}</b>
                    <span>SL bán</span>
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
              SL đẩy: <b className="ok">{fmt.num(selSummary.sl_ban_sau_chot)}</b> SP ·{' '}
              <b>{fmt.num(selSummary.don_chot)}</b> đơn ({fmt.num(selSummary.so_ma_da_day)}/{fmt.num(selSummary.so_ma)} SPU)
            </span>
            <span>
              DT đẩy: <b className="ok">{fmt.moneyFull(selSummary.dt_sau_chot)}</b>
            </span>
            <span>
              Tồn CK: <b>{fmt.num(selSummary.ton_hien_tai)}</b> ({fmt.money(selSummary.gt_hien_tai)}) · giảm{' '}
              <b>{fmt.num(selSummary.sl_giam_ton)}</b>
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
            ...(perKho ? [{ key: 'kho', label: 'Kho', render: (r) => khoShort(r.kho) }] : []),
            {
              key: 'trang_thai_day',
              label: 'TT',
              render: (r) => badgeDay(r),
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
              key: 'sl_ban_sau_chot',
              label: 'SL đẩy',
              className: 'num',
              sort: true,
              sortValue: (r) => r.sl_ban_sau_chot,
              tip: 'SL bán tại đúng kho sau ngày chốt → cuối kỳ (không bù tồn; có thể lớn hơn tồn chốt nếu bán/điều chuyển từ nguồn khác).',
              render: (r) => fmt.num(r.sl_ban_sau_chot),
            },
            {
              key: 'dt_sau_chot',
              label: 'DT đẩy',
              className: 'num heat-cell',
              sort: true,
              sortValue: (r) => r.dt_sau_chot,
              cellStyle: dtHeat,
              render: (r) => fmt.moneyFull(r.dt_sau_chot),
            },
            {
              key: 'don_chot',
              label: 'Đơn',
              className: 'num',
              sort: true,
              sortValue: (r) => r.don_chot,
              render: (r) => fmt.num(r.don_chot),
            },
            {
              key: 'ton_hien_tai',
              label: 'Tồn CK',
              className: 'num',
              sort: true,
              sortValue: (r) => r.ton_hien_tai,
              render: (r) => fmt.num(r.ton_hien_tai),
            },
            {
              key: 'sl_giam_ton',
              label: 'Giảm tồn',
              className: 'num',
              sort: true,
              sortValue: (r) => r.sl_giam_ton,
              tip: 'Tồn chốt − tồn cuối kỳ tại cùng kho (số tồn kho thực giảm), không phải SL đẩy.',
              render: (r) => fmt.num(r.sl_giam_ton),
            },
          ]}
          footer={[
            {
              colSpan: isVn ? 3 : 4,
              content: `Tổng (${fmt.num(selSummary.so_ma)} SPU · đẩy ${fmt.num(selSummary.so_ma_da_day)})`,
            },
            { className: 'num', content: fmt.num(selSummary.ton_luc_chot) },
            { className: 'num', content: fmt.moneyFull(selSummary.gt_luc_chot) },
            { className: 'num', content: fmt.num(selSummary.sl_ban_sau_chot) },
            { className: 'num', content: fmt.moneyFull(selSummary.dt_sau_chot) },
            { className: 'num', content: fmt.num(selSummary.don_chot) },
            { className: 'num', content: fmt.num(selSummary.ton_hien_tai) },
            { className: 'num', content: fmt.num(selSummary.sl_giam_ton) },
          ]}
        />
      </div>
    </div>
  );
}

export default memo(DayTonXau);
