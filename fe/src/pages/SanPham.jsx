import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getCurrentProject, api, peekApi } from '../lib/api';
import { useChartFilter } from '../lib/chartFilter';
import { useApi } from '../lib/useApi';
import { fmt } from '../lib/format';
import { barLineShare, doughnut } from '../lib/charts';
import BadgePk from '../components/BadgePk';
import ChartCanvas from '../components/ChartCanvas';
import DataTable from '../components/DataTable';
import Kpi from '../components/Kpi';
import { tipMaTrungGian, subMaTrungGian } from '../lib/maTrungGian';
import SparkKpi from '../components/SparkKpi';
import KpiGhiChu from '../components/KpiGhiChu';
import PageLoading, { RefetchOverlay } from '../components/PageLoading';

const PK_COLORS = {
  'Tồn xấu': '#ef4444',
  'Bán chạy': '#22c55e',
  'Bán chậm': '#f59e0b',
  'Bán thường': '#3b82f6',
  'Hàng mới': '#38bdf8',
};

const Ico = {
  money: (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v10M9.5 9.5c.8-1 4.5-1.5 4.5 1s-3 1.8-3 2.8 2.8 1.5 4 0" />
    </svg>
  ),
  box: (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
    </svg>
  ),
  tag: (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <path d="M20 12 12 4H5v7l8 8 7-7z" />
      <circle cx="8.5" cy="8.5" r="1.2" />
    </svg>
  ),
  layers: (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <path d="M12 2 2 7l10 5 10-5-10-5z" />
      <path d="M2 12l10 5 10-5M2 17l10 5 10-5" />
    </svg>
  ),
};

function pctVsPrev(cur, prev) {
  const a = Number(cur);
  const b = Number(prev);
  if (!Number.isFinite(a) || !Number.isFinite(b) || b === 0) return 0;
  return (a - b) / b;
}

/** Heat nhạt→đậm theo min/max của cột trong bảng. */
function heatStyle(rows, key, rgb) {
  const vals = (rows || []).map((r) => Number(r[key]) || 0);
  const min = vals.length ? Math.min(...vals) : 0;
  const max = vals.length ? Math.max(...vals) : 0;
  const span = max - min || 1;
  const [r, g, b] = rgb;
  return (row) => {
    const t = ((Number(row[key]) || 0) - min) / span;
    const a = 0.06 + t * 0.26;
    return { background: `rgba(${r},${g},${b},${a})`, color: '#0f172a' };
  };
}

function nhomDat80(rows) {
  let cum = 0;
  const out = [];
  for (const r of rows || []) {
    out.push(r);
    cum += Number(r.ty_trong_pct) || 0;
    if (cum >= 80) break;
  }
  return out;
}

function tenKhoNgan(kho) {
  const ten = { 'KHO NHẬT BẢN': 'Nhật có VAT', 'KHO NHẬT BẢN KHÔNG VAT': 'Nhật không VAT', 'KHO THÁI LAN': 'Thái', 'KHO MỸ': 'Mỹ' };
  return String(kho || '').split('|').map((k) => ten[k] || k).join(', ');
}

function SanPham({ filters, project }) {
  const isGlobal = project === 'global';
  const applyChartFilter = useChartFilter();
  const { data, error, loading, refreshing } = useApi('/api/san-pham', filters);
  // Ô DT đầu trang lấy thẳng từ Tổng quan để số tiền và % luôn trùng với «DT chốt» bên đó.
  const { data: tongQuan, error: loiTongQuan, refreshing: dangTaiTq } = useApi('/api/overview', filters);
  const [nhomPop, setNhomPop] = useState(false);
  const nhomPopRef = useRef(null);
  const [pkFocus, setPkFocus] = useState(null);
  const [pkDetail, setPkDetail] = useState(null);
  const [pkLoading, setPkLoading] = useState(false);
  const [pkError, setPkError] = useState('');

  const togglePk = useCallback((label) => {
    setPkFocus((cur) => (cur === label ? null : label));
  }, []);

  useEffect(() => {
    if (!nhomPop) return undefined;
    const onDoc = (e) => {
      if (nhomPopRef.current && !nhomPopRef.current.contains(e.target)) setNhomPop(false);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') setNhomPop(false);
    };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, [nhomPop]);

  useEffect(() => {
    if (pkFocus === 'Xi') setPkFocus(null);
  }, [pkFocus]);

  useEffect(() => {
    if (!pkFocus || pkFocus === 'Xi') {
      setPkDetail(null);
      setPkError('');
      setPkLoading(false);
      return undefined;
    }
    let cancelled = false;
    const q = { ...filters, phan_khuc: pkFocus, ...(isGlobal ? { moc_pk: 1 } : {}) };
    const cached = peekApi('/api/spu-by-pk', q);
    setPkDetail(cached);
    setPkLoading(!cached);
    setPkError('');
    api('/api/spu-by-pk', q)
      .then((res) => {
        if (cancelled) return;
        setPkDetail(res);
        setPkLoading(false);
      })
      .catch((e) => {
        if (cancelled) return;
        setPkError(String(e.message || e));
        setPkLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [pkFocus, filters, isGlobal]);

  const pkIn = useMemo(
    () =>
      (data?.byPk || [])
        .filter((r) => r.tinh_vao_tong !== false && r.phan_khuc !== 'Xi')
        .slice()
        .sort((a, b) => (Number(b.so_ma) || 0) - (Number(a.so_ma) || 0)),
    [data]
  );

  const drawPk = useCallback(
    (canvas) => {
      if (!pkIn.length) return;
      const total = pkIn.reduce((s, r) => s + (Number(r.so_ma) || 0), 0);
      doughnut(
        canvas,
        pkIn.map((r) => r.phan_khuc),
        pkIn.map((r) => r.so_ma),
        pkIn.map((r) => PK_COLORS[r.phan_khuc] || '#94a3b8'),
        {
          format: 'pct',
          hideLegend: true,
          center: `${fmt.num(total)} SPU`,
          centerSub: '',
          minLabelPct: 4,
          labelSize: 11,
          cutout: '64%',
          onClick: (label) => togglePk(label),
        }
      );
    },
    [pkIn, togglePk]
  );
  const drawNhom = useCallback(
    (canvas) => {
      if (!data) return;
      barLineShare(
        canvas,
        data.byNhom.map((r) => r.nhom),
        data.byNhom.map((r) => r.dt),
        data.byNhom.map((r) => r.ty_trong_pct),
        { onClick: (label) => applyChartFilter({ phan_nhom: label }) }
      );
    },
    [data, applyChartFilter]
  );

  const topDt = data?.topDt || data?.top || [];
  const topTon = data?.topTon || [];
  const dtHeat = useMemo(() => heatStyle(topDt, 'dt', [22, 163, 74]), [topDt]);
  const gtHeat = useMemo(() => heatStyle(topTon, 'gt', [220, 38, 38]), [topTon]);
  const nhom80Rows = useMemo(() => nhomDat80(data?.byNhom), [data]);

  if (error && !data) return <div className="error">{error}</div>;
  if (!data) {
    if (loading) return <PageLoading />;
    return <div className="loading">Không có dữ liệu.</div>;
  }

  const k = data.kpi || {};
  const trend = data.trend || {};
  const laDoDa = getCurrentProject() === 'do_da';
  const compareHint = data.compare_label || trend.label || 'cùng kỳ tháng trước';
  const dtChot = tongQuan?.kpi?.dt;
  const pctSpu = pctVsPrev(k.so_spu, k.so_spu_truoc);
  const pctXivang =
    trend.dt_xivang?.pct != null
      ? Number(trend.dt_xivang.pct)
      : pctVsPrev(k.dt_xivang, k.dt_xivang_truoc);
  const pctNhom80 = pctVsPrev(k.so_nhom_80, k.so_nhom_80_truoc);
  const pkTotal = pkIn.reduce((s, r) => s + (Number(r.so_ma) || 0), 0);

  return (
    <div className="page-stack sp-page page-refetch-host">
      <RefetchOverlay show={refreshing || dangTaiTq} />
      <div className={`kpi-row kpi-row-${laDoDa ? 4 : 5}`}>
        <SparkKpi
          label="DT chốt"
          tip="Trùng với DT chốt ở Tổng quan, gồm cả DT mã trung gian. Các bảng, biểu đồ bên dưới chỉ chia phần đã có mã sản phẩm (không gồm mã trung gian)."
          icon={Ico.money}
          value={dtChot != null ? fmt.money(dtChot) : loiTongQuan ? '—' : '…'}
          color="#5b4cdb"
          pct={tongQuan?.trend?.dt?.pct}
          spark={tongQuan?.trend?.dt?.spark || []}
          compareHint={compareHint}
        />
        <SparkKpi
          label="SPU có bán"
          icon={Ico.box}
          value={fmt.num(k.so_spu)}
          color="#3b82f6"
          pct={pctSpu}
          spark={trend.so_spu?.spark || []}
          compareHint={compareHint}
        />
        {laDoDa ? null : (
          <Kpi
            label="DT mã trung gian"
            tip={tipMaTrungGian(k.dt_trung_gian_ct, "Đã nằm trong DT chốt, không nằm trong các bảng, biểu đồ bên dưới.")}
            hoverTitle={k.dt_trung_gian_ct ? tipMaTrungGian(k.dt_trung_gian_ct) : undefined}
            sub={subMaTrungGian(k.dt_trung_gian_ct)}
            icon={Ico.tag}
            tone="warn"
            value={fmt.money(k.dt_trung_gian)}
          />
        )}
        <SparkKpi
          label="DT XIVANGVANG"
          tip="Đã gồm trong DT chốt."
          icon={Ico.tag}
          value={fmt.money(k.dt_xivang)}
          color="#0f766e"
          pct={pctXivang}
          spark={trend.dt_xivang?.spark || []}
          compareHint={compareHint}
        />
        <div className={`kpi-pop align-end${nhomPop ? ' is-open' : ''}`} ref={nhomPopRef}>
          <SparkKpi
            label="Nhóm đạt 80% DT"
            tip="Bấm để xem các phân nhóm cộng dồn ≥ 80% DT. So với cùng số ngày liền trước."
            icon={Ico.layers}
            value={fmt.num(k.so_nhom_80)}
            color="#64748b"
            pct={pctNhom80}
            spark={trend.so_nhom?.spark || []}
            compareHint={compareHint}
            onClick={() => setNhomPop((v) => !v)}
          />
          {nhomPop ? (
            <div className="kpi-pop-panel" role="dialog" aria-label="Nhóm đạt 80% DT">
              <div className="kpi-pop-title">Phân nhóm đạt ≥ 80% DT</div>
              <DataTable
                searchPlaceholder="Tìm nhóm…"
                wrapClassName="kpi-pop-table"
                rows={nhom80Rows}
                columns={[
                  { key: 'nhom', label: 'Nhóm / mã', search: true },
                  {
                    key: 'sl',
                    label: 'SL bán',
                    className: 'num',
                    sort: true,
                    sortValue: (r) => r.sl,
                    render: (r) => fmt.num(r.sl),
                  },
                  {
                    key: 'dt',
                    label: 'Giá trị',
                    className: 'num',
                    sort: true,
                    sortValue: (r) => r.dt,
                    render: (r) => fmt.moneyFull(r.dt),
                  },
                  {
                    key: 'ty_trong_pct',
                    label: '% DT',
                    className: 'num',
                    sort: true,
                    sortValue: (r) => r.ty_trong_pct,
                    render: (r) => `${fmt.num(r.ty_trong_pct, 1)}%`,
                  },
                ]}
              />
            </div>
          ) : null}
        </div>
      </div>
      <KpiGhiChu label={compareHint} />

      <div className="grid-2">
        <div className="card sp-pk-card">
          <h2>
            Phân khúc SPU
            {isGlobal && data.asOf ? (
              <span className="muted sp-asof" title="Hàng (CHẾ TÁC) tính 60 ngày">
                {' '}
                (theo số bán 30 ngày đến {data.asOf.split('-').reverse().join('/')})
              </span>
            ) : null}
          </h2>
          <div className="sp-pk-split overview-spu-split">
            <div className="overview-spu-donut">
              <ChartCanvas draw={drawPk} />
            </div>
            <ul className="overview-spu-legend">
              {pkIn.map((r) => {
                const color = PK_COLORS[r.phan_khuc] || '#94a3b8';
                const on = pkFocus === r.phan_khuc;
                const pct = pkTotal ? (Number(r.so_ma) || 0) / pkTotal : 0;
                return (
                  <li key={r.phan_khuc}>
                    <button
                      type="button"
                      className={`overview-spu-leg${on ? ' on' : ''}`}
                      onClick={() => togglePk(r.phan_khuc)}
                    >
                      <span className="overview-spu-left">
                        <i className="overview-spu-dot" style={{ background: color }} aria-hidden />
                        <span className="overview-spu-name">{r.phan_khuc}</span>
                      </span>
                      <span className="overview-spu-count num">
                        {fmt.num(r.so_ma)}
                      </span>
                    </button>
                  </li>
                );
              })}
              {!pkIn.length ? <li className="muted">Không có dữ liệu</li> : null}
            </ul>
          </div>
        </div>
        <div className="card">
          <h2>Doanh thu theo phân nhóm (Pareto)</h2>
          <ChartCanvas draw={drawNhom} tall />
        </div>
      </div>

      {pkFocus ? (
        <div className="card sp-pk-detail">
          <div className="table-card-head">
            <h2>
              SPU · <BadgePk pk={pkFocus} /> (
              {pkLoading && !pkDetail ? '…' : fmt.num(pkDetail?.rows?.length ?? pkDetail?.so_ma ?? 0)})
            </h2>
          </div>
          {pkError ? <div className="error">{pkError}</div> : null}
          {pkLoading && !pkDetail ? (
            <PageLoading inline>Đang tải danh sách SPU…</PageLoading>
          ) : null}
          {pkDetail ? (
            <DataTable
              searchPlaceholder="Tìm SPU…"
              wrapClassName="sp-pk-detail-table"
              rows={pkDetail.rows || []}
              columns={[
                {
                  key: 'spunew',
                  label: 'SPU',
                  search: true,
                  searchValue: (r) => r.spunew || r.spu_key || '',
                  render: (r) => r.spunew || r.spu_key || '',
                },
                { key: 'ten_san_pham', label: 'Tên sản phẩm' },
                {
                  key: 'sl_ban',
                  label: 'SL bán',
                  className: 'num',
                  sort: true,
                  sortValue: (r) => r.sl_ban,
                  render: (r) => fmt.num(r.sl_ban),
                },
                {
                  key: 'dt',
                  label: 'Tổng DT',
                  className: 'num',
                  sort: true,
                  sortValue: (r) => r.dt,
                  render: (r) => fmt.moneyFull(r.dt),
                },
                {
                  key: 'ton',
                  label: 'Tồn kho',
                  className: 'num',
                  sort: true,
                  sortValue: (r) => r.ton,
                  render: (r) => fmt.num(r.ton),
                },
                {
                  key: 'dang_ve',
                  label: 'Đang về',
                  className: 'num',
                  sort: true,
                  sortValue: (r) => r.dang_ve,
                  render: (r) => fmt.num(r.dang_ve),
                },
                {
                  key: 'ton_du_kien',
                  label: 'Tồn dự kiến',
                  className: 'num',
                  sort: true,
                  sortValue: (r) => r.ton_du_kien,
                  render: (r) => fmt.num(r.ton_du_kien),
                },
              ]}
            />
          ) : null}
        </div>
      ) : null}

      <div className="grid-2 sp-top-grid">
        <div className="card">
          <h2>
            Top SPU có doanh thu cao nhất
            {data.asOf ? (
              <span className="muted sp-asof" title="Tính gộp mọi kho. Hàng (CHẾ TÁC) tính 60 ngày.">
                {' '}
                (phân khúc theo số bán 30 ngày đến {data.asOf.split('-').reverse().join('/')})
              </span>
            ) : null}
          </h2>
          <DataTable
            searchPlaceholder="Tìm SPU…"
            wrapClassName={isGlobal ? 'sp-top-table sp-top-nho' : 'sp-top-table'}
            rows={topDt}
            columns={[
              { key: 'phan_khuc', label: 'Phân khúc', render: (r) => (r.phan_khuc ? <BadgePk pk={r.phan_khuc} /> : '') },
              {
                key: 'spunew',
                label: 'SPU',
                className: isGlobal ? 'sp-ma' : '',
                search: true,
                searchValue: (r) => r.spunew || r.spu_key || '',
                render: (r) => r.spunew || r.spu_key || '',
              },
              { key: 'ten_san_pham', label: 'Tên sản phẩm', className: 'sp-ten' },
              {
                key: 'dt',
                label: 'Doanh thu',
                className: 'num heat-cell',
                sort: true,
                sortValue: (r) => r.dt,
                cellStyle: dtHeat,
                render: (r) => fmt.moneyFull(r.dt),
              },
              {
                key: 'sl',
                label: 'SL kỳ lọc',
                className: 'num',
                sort: true,
                sortValue: (r) => r.sl,
                render: (r) => fmt.num(r.sl),
              },
              {
                key: 'sl_30',
                label: 'SL 30 ngày',
                className: 'num',
                sort: true,
                sortValue: (r) => r.sl_30,
                render: (r) => fmt.num(r.sl_30),
              },
            ]}
          />
        </div>
        <div className="card">
          <h2 title={isGlobal ? 'Tính theo từng kho, hai kho Nhật tính chung — giống trang Tồn kho cuối kỳ.' : undefined}>
            Top SPU có giá trị tồn xấu cao nhất
          </h2>
          <DataTable
            searchPlaceholder="Tìm SPU…"
            wrapClassName={isGlobal ? 'sp-top-table sp-top-nho' : 'sp-top-table'}
            rows={topTon}
            columns={[
              ...(isGlobal
                ? []
                : [{ key: 'phan_khuc', label: 'Phân khúc', render: (r) => <BadgePk pk={r.phan_khuc} /> }]),
              {
                key: 'spunew',
                label: 'SPU',
                className: isGlobal ? 'sp-ma' : '',
                search: true,
                searchValue: (r) => r.spunew || r.spu_key || '',
                render: (r) => r.spunew || r.spu_key || '',
              },
              { key: 'ten_san_pham', label: 'Tên sản phẩm' },
              ...(isGlobal ? [{ key: 'kho', label: 'Kho', render: (r) => tenKhoNgan(r.kho) }] : []),
              {
                key: 'gt',
                label: 'GT tồn',
                className: 'num heat-cell',
                sort: true,
                sortValue: (r) => r.gt,
                cellStyle: gtHeat,
                render: (r) => fmt.moneyFull(r.gt),
              },
              {
                key: 'sl_ton',
                label: 'SL tồn',
                className: 'num',
                sort: true,
                sortValue: (r) => r.sl_ton,
                render: (r) => fmt.num(r.sl_ton),
              },
              {
                key: 'dt',
                label: 'DT kỳ',
                className: 'num',
                sort: true,
                sortValue: (r) => r.dt,
                render: (r) => fmt.moneyFull(r.dt),
              },
            ]}
          />
        </div>
      </div>
    </div>
  );
}

export default memo(SanPham);
