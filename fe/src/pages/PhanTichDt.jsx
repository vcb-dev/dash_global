import { memo, useEffect, useRef, useState } from 'react';
import { useApi } from '../lib/useApi';
import { api, peekApi, getCurrentProject } from '../lib/api';
import { fmt } from '../lib/format';
import DataTable from '../components/DataTable';
import Kpi from '../components/Kpi';
import KpiGhiChu from '../components/KpiGhiChu';
import SmartbiSection from '../components/SmartbiSection';
import PageLoading, { RefetchOverlay } from '../components/PageLoading';

function withNvRank(rows) {
  const list = rows || [];
  const ranked = list
    .map((r, i) => ({ r, i, dt: Number(r.dt) || 0 }))
    .sort((a, b) => b.dt - a.dt || a.i - b.i);
  const rankOf = new Map(ranked.map((x, idx) => [x.r, idx + 1]));
  return list.map((r) => ({ ...r, _rank: rankOf.get(r) || 99 }));
}

function deltaNode(v, asMoney = true) {
  if (v == null || Number.isNaN(Number(v))) return '—';
  const n = Number(v);
  const cls = n > 0 ? 'delta-up' : n < 0 ? 'delta-down' : '';
  const sign = n > 0 ? '+' : '';
  const body = asMoney ? fmt.moneyFull(n) : fmt.num(n);
  return <span className={cls}>{`${sign}${body}`}</span>;
}

function pctVsPrev(cur, prev) {
  const a = Number(cur);
  const b = Number(prev);
  // Kỳ trước = 0 / thiếu data → không nhảy +100% bừa; hiện 0 đến khi có số để so.
  if (!Number.isFinite(a) || !Number.isFinite(b) || b === 0) return 0;
  return (a - b) / b;
}

/** "KHO NHẬT BẢN" → "Nhật Bản" (tiết diện tích cột). */
function khoShort(kho) {
  const s = String(kho || '').trim();
  if (!s || s === '—') return '—';
  return s.replace(/^KHO\s+/i, '');
}

/** ↑/↓ % so kỳ trước — cùng style Overview/Phễu. */
function CompareHint({ pct, days, prior, label }) {
  if (pct == null || Number.isNaN(Number(pct))) {
    return <span className="muted">—</span>;
  }
  const n = Number(pct);
  const up = n > 0;
  const down = n < 0;
  const flat = n === 0;
  const hasPrior = prior != null && Number.isFinite(Number(prior)) && Number(prior) > 0;
  const pctTxt = flat ? '0%' : `${up ? '+' : ''}${fmt.pct(n)}`;
  const hint =
    label ||
    (days != null ? `${days} ngày trước` : 'kỳ trước');
  return (
    <div className={`kpi-delta ${up ? 'up' : ''} ${down ? 'down' : ''}`.trim()}>
      <span className="kpi-delta-main">
        <span aria-hidden>{up ? '↑' : down ? '↓' : '→'}</span> {pctTxt}
        <span className="kpi-delta-hint">
          {' '}
          {hint}
          {hasPrior ? ` (${fmt.num(prior)})` : ''}
        </span>
      </span>
    </div>
  );
}

/** Số nhỏ (hủy/hoàn): hiện tăng/giảm N so với kỳ trước (M) — không dùng %. */
function CountCompareHint({ cur, prior, label }) {
  const a = Number(cur);
  const b = Number(prior);
  if (!Number.isFinite(a) || !Number.isFinite(b)) {
    return <span className="muted">—</span>;
  }
  const d = a - b;
  const up = d > 0;
  const down = d < 0;
  const hint = label || 'kỳ trước';
  return (
    <div className={`kpi-delta ${up ? 'up' : ''} ${down ? 'down' : ''}`.trim()}>
      <span className="kpi-delta-main">
        <span aria-hidden>{up ? '↑' : down ? '↓' : '→'}</span> {fmt.num(Math.abs(d))}
        <span className="kpi-delta-hint">
          {' '}
          so với {hint} ({fmt.num(b)})
        </span>
      </span>
    </div>
  );
}

function KhachTable({ title, keyLabel, rows }) {
  return (
    <div className="card">
      <h2>{title}</h2>
      <DataTable
        wrapClassName="pt-fill"
        rows={rows}
        columns={[
          { key: 'ten', label: keyLabel },
          { key: 'don', label: 'Đơn', className: 'num', sort: true, sortValue: (r) => r.don, render: (r) => fmt.num(r.don) },
          {
            key: 'ty_le',
            label: '% đơn',
            className: 'num',
            sort: true,
            sortValue: (r) => r.ty_le ?? -1,
            render: (r) => (r.ty_le == null ? '—' : `${(r.ty_le * 100).toFixed(1).replace('.', ',')}%`),
          },
          { key: 'dt', label: 'DT kỳ', className: 'num', sort: true, sortValue: (r) => r.dt, render: (r) => fmt.moneyFull(r.dt) },
        ]}
      />
    </div>
  );
}

function BridgeTable({ rows, keyLabel }) {
  return (
    <div className="card">
      <h2>{keyLabel} — Δ DT</h2>
      <DataTable
        wrapClassName="pt-fill"
        rows={rows || []}
        columns={[
          { key: 'key', label: keyLabel },
          { key: 'dt', label: 'DT kỳ', className: 'num', sort: true, sortValue: (r) => r.dt, render: (r) => fmt.moneyFull(r.dt) },
          {
            key: 'delta_dt',
            label: 'Δ DT',
            className: 'num',
            sort: true,
            sortValue: (r) => r.delta_dt,
            render: (r) => deltaNode(r.delta_dt),
          },
          { key: 'don', label: 'Đơn', className: 'num', sort: true, sortValue: (r) => r.don, render: (r) => fmt.num(r.don) },
        ]}
      />
    </div>
  );
}

const NV_BY_COLS = [
  { key: 'nv', label: 'NV chăm sóc', search: true },
  { key: 'huy', label: 'Đơn hủy', className: 'num', sort: true, sortValue: (r) => r.huy, render: (r) => fmt.num(r.huy) },
  { key: 'hoan', label: 'Đơn hoàn', className: 'num', sort: true, sortValue: (r) => r.hoan, render: (r) => fmt.num(r.hoan) },
  {
    key: 'tong_tien',
    label: 'Tổng tiền phiếu',
    className: 'num',
    sort: true,
    sortValue: (r) => r.tong_tien,
    render: (r) => fmt.moneyFull(r.tong_tien),
  },
];

function mergeHuyHoan(huy, hoan) {
  const byNv = new Map();
  const add = (rows, field) =>
    (rows || []).forEach((r) => {
      const m = byNv.get(r.nv) || { nv: r.nv, huy: 0, hoan: 0, tong_tien: 0 };
      m[field] += Number(r.so_don) || 0;
      m.tong_tien += Number(r.tong_tien) || 0;
      byNv.set(r.nv, m);
    });
  add(huy, 'huy');
  add(hoan, 'hoan');
  return [...byNv.values()].sort((a, b) => b.huy + b.hoan - (a.huy + a.hoan) || b.tong_tien - a.tong_tien);
}

/** ΔDT = phần do số đơn + phần do TB đơn → phần lớn hơn là nguyên nhân chính. */
/** Bảng hủy / hoàn gom theo SPU (không hiện mã đơn). */
function spuHuyHoanCols(loai, coKho) {
  return [
    { key: 'spu', label: 'SPU', sort: true, search: true },
    { key: 'ten', label: 'Tên sản phẩm', search: true },
    {
      key: 'so_don',
      label: `Đơn ${loai}`,
      className: 'num',
      sort: true,
      sortValue: (r) => r.so_don,
      render: (r) => fmt.num(r.so_don),
    },
    {
      key: 'so_luong',
      label: 'SL',
      className: 'num',
      sort: true,
      sortValue: (r) => r.so_luong,
      render: (r) => fmt.num(r.so_luong),
    },
    {
      key: 'tong_tien',
      label: 'Tiền',
      tip: loai === 'hoàn' && !coKho
        ? 'Tiền khách đã trả cho đơn, chia theo giá từng món.'
        : `Giá trị dòng SPU trong các đơn ${loai} (SL × giá niêm yết − giảm giá dòng).`,
      className: 'num',
      sort: true,
      sortValue: (r) => r.tong_tien,
      render: (r) => fmt.moneyFull(r.tong_tien),
    },
    {
      key: 'ly_do',
      label: `Lý do ${loai}`,
      tip: 'Số đơn theo từng lý do. Global lấy từ ghi chú vận đơn trên POS; Việt Nam, Đồ da lấy từ lý do trả / hủy trên Sapo.',
      className: 'pt-ly-do',
      render: (r) => (r.ly_do || []).map((x) => (
        <span key={x.ly_do} className={x.ly_do === 'Chưa ghi lý do' ? 'muted' : ''}>{x.ly_do}: <b>{fmt.num(x.don)}</b></span>
      )),
    },
    // Việt Nam, Đồ da gộp mọi kho nên không cần cột Kho
    ...(coKho ? [{
      key: 'kho',
      label: 'Kho',
      render: (r) =>
        String(r.kho || '')
          .split(', ')
          .map((k) => khoShort(k))
          .join(', '),
    }] : []),
    { key: 'ngay', label: 'Gần nhất', className: 'pt-ngay', sort: true, sortValue: (r) => r.ngay },
  ];
}

function KpiNvPop({ id, open, setOpen, align = 'start', title, rows, kpiProps }) {
  const wrapRef = useRef(null);
  const isOpen = open === id;

  useEffect(() => {
    if (!isOpen) return undefined;
    const onDoc = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(null);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') setOpen(null);
    };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, [isOpen, setOpen]);

  return (
    <div className={`kpi-pop${isOpen ? ' is-open' : ''}${align === 'end' ? ' align-end' : ''}`} ref={wrapRef}>
      <Kpi
        {...kpiProps}
        onClick={() => setOpen(isOpen ? null : id)}
      />
      {isOpen ? (
        <div className="kpi-pop-panel" role="dialog" aria-label={title}>
          <div className="kpi-pop-title">{title}</div>
          <DataTable
            searchPlaceholder="Tìm NV…"
            wrapClassName="kpi-pop-table"
            rows={rows || []}
            columns={NV_BY_COLS}
          />
        </div>
      ) : null}
    </div>
  );
}

function rowKhId(r) {
  if (!r) return '';
  return String(r.kh_key ?? '').trim() || String(r.phone ?? '').trim();
}

function KhOrderDetail({ row, detail, loading, loadError, onClose, onRetry }) {
  if (!row) return null;
  const tenShow =
    (row.ten && String(row.ten).trim()) ||
    (detail?.ten && String(detail.ten).trim()) ||
    '—';
  const maShow = rowKhId(row) || '—';
  const title = `${tenShow} · ${maShow}`;
  const orders = detail?.orders || [];

  return (
    <div className="pt-kh-detail" role="region" aria-label="Chi tiết đơn khách hàng">
      <div className="pt-kh-detail-head">
        <strong>{title}</strong>
        <button type="button" className="link-btn" onClick={onClose}>
          Đóng
        </button>
      </div>
      {loading ? <p className="muted">Đang tải đơn…</p> : null}
      {!loading && orders.length ? (
        <p className="pt-kh-detail-sum muted">
          {fmt.num(detail?.so_don_chot ?? orders.length)} đơn chốt ·{' '}
          {fmt.num(detail?.tong_sl_sp ?? 0)} SL sản phẩm
        </p>
      ) : null}
      {!loading && loadError ? (
        <div className="pt-kh-detail-err">
          <p>Không tải được chi tiết đơn (DB bận hoặc timeout).</p>
          <p className="muted">
            Trên bảng: {fmt.num(row.so_don)} đơn chốt · {fmt.num(row.sl_ban)} SL SP — thử lại sau vài giây.
          </p>
          {onRetry ? (
            <button type="button" className="link-btn" onClick={onRetry}>
              Thử lại
            </button>
          ) : null}
        </div>
      ) : null}
      {!loading && !loadError && !orders.length ? (
        <p className="muted">Không có đơn chốt trong kỳ.</p>
      ) : null}
      {orders.map((o) => {
        const slOrder =
          o.sl_sp != null
            ? o.sl_sp
            : (o.lines || []).reduce((s, l) => s + (Number(l.so_luong) || 0), 0);
        return (
        <div key={o.order_id} className="pt-kh-order">
          <div className="pt-kh-order-head">
            <span>
              Đơn chốt <b>{o.order_id}</b>
              {o.ngay ? ` · ${o.ngay}` : ''}
              {' · '}
              <span className="num">{fmt.num(slOrder)} SP</span>
            </span>
            <span className="num">DT {fmt.moneyFull(o.dt)}</span>
          </div>
          <DataTable
            wrapClassName="pt-kh-lines"
            rows={o.lines || []}
            columns={[
              { key: 'spu_key', label: 'SPU' },
              { key: 'ten_san_pham', label: 'Sản phẩm' },
              {
                key: 'so_luong',
                label: 'SL SP',
                className: 'num',
                render: (r) => fmt.num(r.so_luong),
              },
            ]}
          />
        </div>
        );
      })}
    </div>
  );
}

function PhanTichDt({ filters, project }) {
  const { data, error, loading, refreshing } = useApi('/api/phan-tich-dt', filters);
  const [nvPop, setNvPop] = useState(null);
  const [khFocus, setKhFocus] = useState(null);
  const [khDetail, setKhDetail] = useState(null);
  const [khLoad, setKhLoad] = useState(false);
  const [khDetailError, setKhDetailError] = useState(false);
  const [khRetry, setKhRetry] = useState(0);
  const isVn = (project || 'global') === 'vietnam';

  useEffect(() => {
    if (!khFocus) {
      setKhDetail(null);
      setKhDetailError(false);
      return undefined;
    }
    const key = rowKhId(khFocus);
    if (!key || loading) return undefined;
    let cancelled = false;
    const q = { ...filters, kh_key: key };
    const cached = peekApi('/api/phan-tich-dt-kh', q);
    if (cached) setKhDetail(cached);
    setKhLoad(!cached);
    setKhDetailError(false);
    api('/api/phan-tich-dt-kh', q)
      .then((d) => {
        if (!cancelled) {
          setKhDetail(d);
          setKhDetailError(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setKhDetail(null);
          setKhDetailError(true);
        }
      })
      .finally(() => {
        if (!cancelled) setKhLoad(false);
      });
    return () => {
      cancelled = true;
    };
  }, [khFocus, khRetry, loading, filters.from, filters.to, filters.kho, filters.phan_khuc, filters.phan_nhom, filters.ma_cu_moi, filters.spu]);

  if (error && !data) return <div className="error">{error}</div>;
  if (!data) {
    if (loading) return <PageLoading />;
    return <div className="loading">Không có dữ liệu.</div>;
  }

  const k = data.kpi || {};
  const vh = data.van_hanh || {};
  const tra = vh.tra_hang || {};
  const compareKpiLabel = data.compare_hint || 'cùng kỳ tháng trước';
  const topKh = data.khach?.top || [];
  const pctDt = k.delta_pct != null ? Number(k.delta_pct) : pctVsPrev(k.dt, k.dt_truoc);
  const pctDon = pctVsPrev(k.so_don, k.so_don_truoc);
  const pctTb = pctVsPrev(k.tb_don, k.tb_don_truoc);
  const compareLabel = tra.compare_hint || 'cùng kỳ tháng trước';
  const nvStarRows = withNvRank(vh.nv);

  return (
    <div className="page-stack pt-page page-refetch-host">
      <RefetchOverlay show={refreshing} />
      <div className="kpi-row">
        <Kpi
          label="Doanh thu kỳ"
          value={fmt.money(k.dt)}
          sub={<CompareHint pct={pctDt} label={compareKpiLabel} />}
        />
        <Kpi label="Số đơn" value={fmt.num(k.so_don)} sub={<CompareHint pct={pctDon} label={compareKpiLabel} />} />
        <Kpi label="TB đơn" value={fmt.money(k.tb_don)} sub={<CompareHint pct={pctTb} label={compareKpiLabel} />} />
        <KpiNvPop
          id="huy-hoan"
          open={nvPop}
          setOpen={setNvPop}
          align="end"
          title="NV chăm sóc — đơn hủy / hoàn"
          rows={mergeHuyHoan(vh.don_huy_by_nv, vh.don_hoan_by_nv)}
          kpiProps={{
            label: 'Đơn hủy / hoàn',
            value: `${fmt.num(tra.don_huy)} / ${fmt.num(tra.don_hoan)}`,
            tone: 'danger',
            sub: (
              <CountCompareHint
                cur={Number(tra.don_huy) + Number(tra.don_hoan)}
                prior={Number(tra.don_huy_truoc) + Number(tra.don_hoan_truoc)}
                label={compareLabel}
              />
            ),
          }}
        />
      </div>
      <KpiGhiChu label={compareKpiLabel} />

      {data.khach_vung ? (
        <div className={data.khach_vung.gioi_tinh.length ? 'grid-2 pt-match-row pt-khach-vung' : 'pt-khach-vung'}>
          <KhachTable title="Khu vực khách mua" keyLabel="Tỉnh / thành" rows={data.khach_vung.khu_vuc} />
          {data.khach_vung.gioi_tinh.length ? (
            <KhachTable title="Giới tính người mua" keyLabel="Giới tính" rows={data.khach_vung.gioi_tinh} />
          ) : null}
        </div>
      ) : null}

      <div className="pt-huy-hoan">
        <div className="card">
          <h2>Chi tiết đơn hoàn theo SPU</h2>
          <DataTable
            searchPlaceholder="Tìm SPU / tên…"
            wrapClassName="pt-detail"
            rows={vh.spu_hoan_rows || []}
            columns={spuHuyHoanCols('hoàn', getCurrentProject() === 'global')}
          />
        </div>
        <div className="card">
          <h2>Chi tiết đơn hủy theo SPU</h2>
          <DataTable
            searchPlaceholder="Tìm SPU / tên…"
            wrapClassName="pt-detail"
            rows={vh.spu_huy_rows || []}
            columns={spuHuyHoanCols('hủy', getCurrentProject() === 'global')}
          />
        </div>
      </div>

      <div className="grid-2 pt-overview pt-match-row">
        <div className="card">
          <h2>DT theo kênh</h2>
          <DataTable
            wrapClassName="pt-fill"
            rows={data.kenh || []}
            columns={[
              { key: 'kenh', label: 'Kênh' },
              {
                key: 'dt',
                label: 'DT kỳ',
                className: 'num',
                sort: true,
                sortValue: (r) => r.dt,
                render: (r) => fmt.moneyFull(r.dt),
              },
              {
                key: 'dt_truoc',
                label: 'DT trước',
                className: 'num',
                sort: true,
                sortValue: (r) => r.dt_truoc,
                render: (r) => fmt.moneyFull(r.dt_truoc),
              },
              {
                key: 'delta_dt',
                label: 'Chênh lệch',
                className: 'num',
                sort: true,
                sortValue: (r) => r.delta_dt,
                render: (r) => deltaNode(r.delta_dt),
              },
              {
                key: 'don',
                label: 'Đơn',
                className: 'num',
                sort: true,
                sortValue: (r) => r.don,
                render: (r) => fmt.num(r.don),
              },
            ]}
          />
        </div>
        <div className="card">
          <h2>KH theo đơn / DT ({fmt.num(topKh.length)})</h2>
          <DataTable
            wrapClassName="pt-fill pt-kh-table"
            searchPlaceholder="Tìm KH…"
            rows={topKh}
            onRowClick={(r) =>
              setKhFocus((cur) => (cur && rowKhId(cur) === rowKhId(r) ? null : r))
            }
            rowClassName={(r) => (khFocus && rowKhId(khFocus) === rowKhId(r) ? 'row-on' : '')}
            columns={[
              {
                key: 'phone',
                label: 'KH',
                search: true,
                searchValue: (r) => `${r.ten || ''} ${r.phone || ''} ${r.kh_key || ''}`,
                render: (r) => rowKhId(r) || '—',
              },
              {
                key: 'ten',
                label: 'Tên',
                search: true,
                searchValue: (r) => r.ten || '',
                render: (r) => (r.ten && String(r.ten).trim()) || '—',
              },
              {
                key: 'so_don',
                label: 'Đơn chốt',
                className: 'num',
                sort: true,
                sortValue: (r) => r.so_don,
                render: (r) => fmt.num(r.so_don),
              },
              {
                key: 'sl_ban',
                label: 'SL SP',
                className: 'num',
                sort: true,
                sortValue: (r) => r.sl_ban,
                render: (r) => fmt.num(r.sl_ban),
              },
              {
                key: 'dt',
                label: 'DT',
                className: 'num',
                sort: true,
                sortValue: (r) => r.dt,
                render: (r) => fmt.moneyFull(r.dt),
              },
            ]}
          />
          <KhOrderDetail
            row={khFocus}
            detail={khDetail}
            loading={khLoad}
            loadError={khDetailError}
            onClose={() => setKhFocus(null)}
            onRetry={() => setKhRetry((n) => n + 1)}
          />
        </div>
      </div>

      {isVn ? <SmartbiSection from={filters?.from} to={filters?.to} /> : null}

      <div className="card pt-nv-star-card">
        <h2>
          <span className="pt-nv-title-star" aria-hidden>
            ★
          </span>{' '}
          Nhân viên ngôi sao
        </h2>
        <DataTable
          wrapClassName="pt-fill"
          rows={nvStarRows}
          columns={[
            {
              key: 'nv',
              label: 'NV',
              search: true,
              render: (r) => {
                const rank = Number(r._rank) || 99;
                const starCls = rank === 1 ? 'r1' : rank === 2 ? 'r2' : rank === 3 ? 'r3' : '';
                const stars = rank === 1 ? '★★★' : rank === 2 ? '★★' : rank === 3 ? '★' : '';
                return (
                  <span className="pt-nv-name">
                    {stars ? (
                      <span className={`pt-nv-star ${starCls}`} aria-hidden>
                        {stars}
                      </span>
                    ) : null}
                    <span>{r.nv}</span>
                  </span>
                );
              },
            },
            {
              key: 'don',
              label: 'Đơn',
              className: 'num',
              sort: true,
              sortValue: (r) => r.don,
              render: (r) => fmt.num(r.don),
            },
            {
              key: 'dt',
              label: 'Doanh thu',
              className: 'num',
              sort: true,
              sortValue: (r) => r.dt,
              render: (r) => fmt.moneyFull(r.dt),
            },
          ]}
        />
      </div>

      <div className="grid-3 pt-match-row">
        <BridgeTable rows={data.bridge?.kho} keyLabel="Kho" />
        <BridgeTable rows={data.bridge?.phan_khuc} keyLabel="Phân khúc" />
        <BridgeTable rows={data.bridge?.chung_loai} keyLabel="Chủng loại" />
      </div>
    </div>
  );
}

export default memo(PhanTichDt);
