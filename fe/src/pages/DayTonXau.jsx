import { memo, useEffect, useMemo, useState } from 'react';
import { useApi } from '../lib/useApi';
import { fmt } from '../lib/format';
import DataTable from '../components/DataTable';
import Kpi from '../components/Kpi';
import CrossSellTonXau from '../components/CrossSellTonXau';
import DayTonXauTeam, { teamCoBan } from '../components/DayTonXauTeam';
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
  return String(kho || '').split('|').map((k) => k.replace(/^KHO\s+/i, '')).join(' + ') || '—';
}

function kyShort(ky) {
  const s = String(ky || '');
  if (!s) return '—';
  return s.replace(/^\d+\.\s*/, '');
}

/** 2026-12-01 → 01/12/2026 */
function ngayVn(ymd) {
  const m = String(ymd || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : ymd || '—';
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

/** Một team: «ĐVKD 2»; nhiều team: «Cửa hàng (5), ĐVKD 2 (1)». */
function teamBan(row) {
  const ds = teamCoBan(row);
  if (!ds.length) return '—';
  return ds.length === 1 ? ds[0].dv : ds.map((t) => `${t.dv} (${fmt.num(t.sl)})`).join(', ');
}
const tongVideo = (row, k) => (row.team_video || []).reduce((s, t) => s + t[k], 0);
const chiTietVideo = (row) =>
  (row.team_video || [])
    .map((t) => `${t.dv}: ${fmt.num(t.video)} video, ${fmt.num(t.view)} lượt xem (${t.kenh.map((k) => k.ten).join(', ')})`)
    .join('\n');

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
  // Bảng mặc định gộp mọi kho; chỉ lọc khi bấm vào ô kho.
  const [chonKho, setChonKho] = useState(null);
  const [chuaVideo, setChuaVideo] = useState(false);

  const isVn = project !== 'global'; // Đồ da tính như Việt Nam
  // Chỉ VN: đơn cross-sell có đẩy được tồn xấu không (theo tag đơn Sapo).
  const [xem, setXem] = useState('ma');
  const xemCross = isVn && xem === 'cross';
  const perKho = data?.perKho !== false;
  const rows = data?.rows || [];
  const byKho = perKho ? data?.byKho || [] : [];
  const activeKho =
    filters.kho && filters.kho !== 'All'
      ? filters.kho
      : perKho
        ? chonKho
        : null;
  const rowsKho = useMemo(
    () => (perKho && chonKho ? rows.filter((r) => r.kho === chonKho) : rows),
    [perKho, rows, chonKho]
  );
  const coTeam = !!data?.team;
  const coTraffic = !!data?.team?.traffic_ok;
  const rowsChuaVideo = useMemo(
    () => (coTraffic ? rowsKho.filter((r) => !r.team_video?.length) : []),
    [rowsKho, coTraffic]
  );
  const locVideo = coTraffic && chuaVideo;
  const visibleRows = locVideo ? rowsChuaVideo : rowsKho;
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
    setChonKho(null);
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
    <div className={`page-stack dtx-page page-refetch-host${coTeam && !xemCross ? ' dtx-co-team' : ''}`}>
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
                return (
                  <option key={s.ngay_snapshot} value={s.ngay_snapshot}>
                    {ngayVn(s.ngay_snapshot)}
                    {tag}
                  </option>
                );
              })
            ) : (
              <option value="">—</option>
            )}
          </select>
        </label>
        {isVn ? (
          <div className="dtx-field">
            <span>Xem</span>
            <div className="seg">
              {[
                ['ma', 'Mã tồn xấu'],
                ['cross', 'Cross-sell'],
              ].map(([v, lab]) => (
                <button key={v} type="button" className={`seg-btn${xem === v ? ' on' : ''}`} onClick={() => setXem(v)}>
                  {lab}
                </button>
              ))}
            </div>
          </div>
        ) : null}
        {xemCross ? null : (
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
        )}
      </div>

      <div className="kpi-row kpi-row-4">
        <Kpi
          label={`Tồn xấu chốt (${ngayVn(snap)})`}
          icon={Ico.tag}
          value={`${fmt.num(k.so_ma)} mã`}
          sub={`Tồn chốt ${fmt.num(k.ton_luc_chot)} SP · GT ${fmt.money(k.gt_luc_chot)}`}
          tip={`Mã còn tồn tại ngày chốt mà không bán được trong 30 ngày trước đó (chế tác 60 ngày). ${isVn ? 'Tính gộp tất cả các kho.' : 'Hàng chế tác đếm 60 ngày từ hôm về kho; khách hủy/hoàn thì đếm lại từ hôm hàng quay về. Tính theo từng kho, hai kho Nhật tính chung.'}`}
        />
        <Kpi
          label={`Đã đẩy (bán đến ${ngayVn(k.ngay_kiem_tra)})`}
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

      {perKho && byKho.length > 0 ? (
        <div className="dtx-kho-grid">
          {byKho.map((r) => {
            const rate = r.so_ma ? (Number(r.so_ma_da_day) || 0) / Number(r.so_ma) : 0;
            const khoaLoc = !!filters.kho && filters.kho !== 'All';
            const trong = !r.so_ma;
            const isSel = chonKho === r.kho;
            return (
              <button
                key={r.kho}
                type="button"
                className={`dtx-kho-card${isSel ? ' is-active' : ''}`}
                aria-pressed={isSel}
                disabled={trong || khoaLoc}
                title={trong || khoaLoc ? undefined : isSel ? 'Bấm lại để xem tất cả kho' : 'Bấm để chỉ xem kho này'}
                onClick={() => setChonKho((cur) => (cur === r.kho ? null : r.kho))}
              >
                <div className="dtx-kho-head">
                  <strong>{khoShort(r.kho)}</strong>
                  <span>
                    Đẩy <b className="ok">{fmt.num(r.so_ma_da_day)}</b>/{fmt.num(r.so_ma)} mã
                    {trong ? '' : ` (${fmt.pct(rate)})`}
                  </span>
                </div>
                <div className="dtx-kho-bar">
                  <i style={{ width: `${Math.round(rate * 100)}%` }} />
                </div>
                <div className="dtx-kho-line">
                  {trong ? (
                    <span>
                      {r.so_ma_xau
                        ? 'Không có mã nào ở trạng thái đang chọn'
                        : `Không có tồn xấu: ${fmt.num(r.so_ma_con_ton)} mã còn tồn đều đang bán hoặc mới về`}
                    </span>
                  ) : (
                    <>
                      <span>
                        Tồn <b>{fmt.num(r.ton_luc_chot)}</b> → <b>{fmt.num(r.ton_hien_tai)}</b>
                      </span>
                      <span>
                        Bán <b className="ok">{fmt.num(r.sl_ban_sau_chot)}</b> SP
                      </span>
                      <span>
                        DT <b>{fmt.money(r.dt_sau_chot)}</b>
                      </span>
                    </>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      ) : null}

      {xemCross ? (
        <CrossSellTonXau filters={filters} />
      ) : (
      <>
      <div className="card table-card dtx-detail">
        <div className="table-card-head dtx-detail-head">
          <div className="dtx-detail-title">
            <h2>
              Danh sách mã tồn xấu{perKho ? ` · ${activeKho ? khoShort(activeKho) : 'tất cả kho'}` : ''}
            </h2>
            <span className="muted dtx-table-count">{fmt.num(visibleRows.length)} mã</span>
            {activeKho && (!filters.kho || filters.kho === 'All') ? (
              <button
                type="button"
                className="dtx-clear-kho"
                onClick={() => setChonKho(null)}
              >
                Xem tất cả kho
              </button>
            ) : null}
            {coTraffic ? (
              <div className="seg">
                {[
                  [false, 'Tất cả', rowsKho.length],
                  [true, 'Chưa có video', rowsChuaVideo.length],
                ].map(([v, lab, n]) => (
                  <button key={lab} type="button" className={`seg-btn${locVideo === v ? ' on' : ''}`} onClick={() => setChuaVideo(v)}>
                    {lab} {fmt.num(n)}
                  </button>
                ))}
              </div>
            ) : null}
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
            {
              key: 'ten_san_pham',
              label: 'Tên sản phẩm',
              className: 'dtx-ten',
              render: (r) => <span title={r.ten_san_pham || ''}>{r.ten_san_pham || '—'}</span>,
            },
            ...(perKho ? [{ key: 'kho', label: 'Kho', render: (r) => khoShort(r.kho) }] : []),
            {
              key: 'trang_thai_day',
              label: 'Trạng thái',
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
              tip: isVn
                ? 'SL bán của mã, gộp tất cả các kho, từ sau ngày chốt đến cuối kỳ. Có thể lớn hơn tồn chốt nếu có hàng nhập thêm.'
                : 'SL bán tại kho đó (hai kho Nhật tính chung) từ sau ngày chốt đến cuối kỳ. Có thể lớn hơn tồn chốt nếu nhập thêm hoặc điều chuyển.',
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
              label: 'Tồn cuối kỳ',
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
              tip: isVn
                ? 'Tồn chốt − tồn cuối kỳ, gộp tất cả các kho (số tồn thực giảm), không phải SL đẩy.'
                : 'Tồn chốt − tồn cuối kỳ tại cùng kho (số tồn thực giảm), không phải SL đẩy.',
              render: (r) => fmt.num(r.sl_giam_ton),
            },
            ...(coTeam
              ? [
                  {
                    key: 'team_ban',
                    label: 'Team bán',
                    sort: true,
                    sortValue: (r) => (r.team_ban?.length ? teamBan(r) : ''),
                    tip: 'Team bán được mã này từ sau ngày chốt đến cuối kỳ. Trong ngoặc là số chiếc khi có nhiều team cùng bán.',
                    render: (r) => teamBan(r),
                  },
                  {
                    key: 'team_video',
                    label: 'Video / view',
                    className: 'num',
                    sort: true,
                    sortValue: (r) => (r.team_video?.length ? tongVideo(r, 'view') : -1),
                    tip: `Video đăng từ ${ngayVn(data.team.tu)} đến ${ngayVn(data.team.den)}. Để chuột vào số để xem team và kênh.`,
                    render: (r) =>
                      !coTraffic ? (
                        '—'
                      ) : r.team_video?.length ? (
                        <span title={chiTietVideo(r)}>
                          {fmt.num(tongVideo(r, 'video'))} / {fmt.num(tongVideo(r, 'view'))}
                        </span>
                      ) : (
                        <span className="muted">Chưa có</span>
                      ),
                  },
                ]
              : []),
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
            ...(coTeam
              ? [
                  { content: '' },
                  {
                    className: 'num',
                    content: coTraffic
                      ? `${fmt.num(visibleRows.reduce((s, r) => s + tongVideo(r, 'video'), 0))} / ${fmt.num(visibleRows.reduce((s, r) => s + tongVideo(r, 'view'), 0))}`
                      : '—',
                  },
                ]
              : []),
          ]}
        />
      </div>
      {coTeam ? <DayTonXauTeam rows={rowsKho} team={data.team} ngay={`${ngayVn(data.team.tu)} – ${ngayVn(data.team.den)}`} /> : null}
      </>
      )}
    </div>
  );
}

export default memo(DayTonXau);
