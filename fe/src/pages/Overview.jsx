import { memo, useCallback, useEffect, useState } from 'react';
import { api } from '../lib/api';
import { useChartFilter } from '../lib/chartFilter';
import { useApi } from '../lib/useApi';
import { fmt } from '../lib/format';
import { bar, doughnut, line } from '../lib/charts';
import BadgePk from '../components/BadgePk';
import ChartCanvas from '../components/ChartCanvas';
import DataTable from '../components/DataTable';
import Kpi from '../components/Kpi';
import SparkKpi from '../components/SparkKpi';

const PK_COLORS = {
  'Tồn xấu': '#ef4444',
  'Bán chạy': '#22c55e',
  'Bán chậm': '#f59e0b',
  'Bán thường': '#3b82f6',
  'Hàng mới': '#38bdf8',
};

const Ico = {
  box: (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
    </svg>
  ),
  money: (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v10M9.5 9.5c.8-1 4.5-1.5 4.5 1s-3 1.8-3 2.8 2.8 1.5 4 0" />
    </svg>
  ),
  cart: (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <circle cx="9" cy="20" r="1.5" />
      <circle cx="18" cy="20" r="1.5" />
      <path d="M3 4h2l2.4 11.2a2 2 0 0 0 2 1.6h7.8a2 2 0 0 0 2-1.5L21 8H7" />
    </svg>
  ),
  tag: (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <path d="M20 12 12 4H5v7l8 8 7-7z" />
      <circle cx="8.5" cy="8.5" r="1.2" />
    </svg>
  ),
  warn: (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <path d="M12 3 2 20h20L12 3z" />
      <path d="M12 10v4M12 17h.01" />
    </svg>
  ),
  truck: (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <path d="M3 7h11v10H3zM14 10h4l3 3v4h-7V10z" />
      <circle cx="7" cy="18" r="1.5" />
      <circle cx="17" cy="18" r="1.5" />
    </svg>
  ),
};

function Overview({ filters }) {
  const applyChartFilter = useChartFilter();
  const { data, error, loading } = useApi('/api/overview', filters);
  const [lookup, setLookup] = useState('');
  const [lookupHtml, setLookupHtml] = useState(null);
  const [pkFocus, setPkFocus] = useState(null);
  const [pkDetail, setPkDetail] = useState(null);
  const [pkLoading, setPkLoading] = useState(false);
  const [pkError, setPkError] = useState('');

  useEffect(() => {
    const q = lookup.trim();
    if (!q) {
      setLookupHtml(null);
      return;
    }
    const t = setTimeout(async () => {
      try {
        const res = await api(`/api/spu-check?key=${encodeURIComponent(q)}`, filters);
        if (!res.found) {
          setLookupHtml(
            <span>
              <b>{q}</b> — <span className="danger">không có trong dim_spu</span>
            </span>
          );
          return;
        }
        setLookupHtml(
          <span>
            {res.rows.map((r, i) => (
              <span key={r.spu_key || i}>
                {i ? <br /> : null}
                <b>{r.spu_key}</b> · {r.ten_san_pham || ''} · <BadgePk pk={r.phan_khuc} /> ·{' '}
                {r.tinh_vao_tong ? (
                  <span className="tag-ok">GIỮ trong Tổng SPU</span>
                ) : (
                  <span className="tag-danger">BỎ khỏi Tổng SPU</span>
                )}
                {r.bo_thu_cong ? ' (thủ công)' : ''}
              </span>
            ))}
          </span>
        );
      } catch (e) {
        setLookupHtml(String(e.message || e));
      }
    }, 250);
    return () => clearTimeout(t);
  }, [lookup, filters]);

  useEffect(() => {
    if (!pkFocus) {
      setPkDetail(null);
      setPkError('');
      setPkLoading(false);
      return;
    }
    let cancelled = false;
    setPkLoading(true);
    setPkError('');
    setPkDetail(null);
    api('/api/spu-by-pk', { ...filters, phan_khuc: pkFocus }, { skipCache: true })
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
  }, [pkFocus, filters]);

  const drawKho = useCallback(
    (canvas) => {
      if (!data) return;
      bar(
        canvas,
        data.byKho.map((r) => r.kho.replace('KHO ', '')),
        data.byKho.map((r) => r.dt),
        {
          horizontal: true,
          color: '#252e80',
          thick: true,
          maxBarThickness: 48,
          categoryPercentage: 0.88,
          barPercentage: 0.92,
          onClick: (label) => applyChartFilter({ kho: label }),
        }
      );
    },
    [data, applyChartFilter]
  );
  const drawMa = useCallback(
    (canvas) => {
      if (!data) return;
      doughnut(
        canvas,
        data.byMa.map((r) => r.ma_cu_moi),
        data.byMa.map((r) => r.dt),
        ['#1e3a8a', '#0f766e', '#64748b'],
        {
          legendNamesOnly: true,
          cutout: '52%',
          labelSize: 11,
          minLabelPct: 8,
          onClick: (label) => applyChartFilter({ ma_cu_moi: label }),
        }
      );
    },
    [data, applyChartFilter]
  );
  const drawDay = useCallback(
    (canvas) => {
      if (!data) return;
      const dayKeys = data.daily.map((r) => r.ngay);
      line(
        canvas,
        data.daily.map((r) => r.ngay.slice(8) + '/' + r.ngay.slice(5, 7)),
        data.daily.map((r) => r.dt),
        data.kpi.benchmark,
        { onClick: (_label, i) => applyChartFilter({ day: dayKeys[i] }) }
      );
    },
    [data, applyChartFilter]
  );

  const drawSpuPk = useCallback(
    (canvas) => {
      const rows = (data?.spuMeta?.byPk || []).filter((r) => r.tinh_vao_tong !== false);
      if (!rows.length) return;
      const total = rows.reduce((s, r) => s + (Number(r.so_ma) || 0), 0);
      doughnut(
        canvas,
        rows.map((r) => r.phan_khuc),
        rows.map((r) => r.so_ma),
        rows.map((r) => PK_COLORS[r.phan_khuc] || '#94a3b8'),
        {
          format: 'num',
          hideLegend: true,
          center: `${fmt.num(total)} SPU`,
          centerSub: '',
          minLabelPct: 2,
          labelSize: 10,
          cutout: '48%',
          onClick: (label) => setPkFocus((cur) => (cur === label ? null : label)),
        }
      );
    },
    [data]
  );

  if (error && !data) return <div className="error">{error}</div>;
  if (!data) return <div className="loading">Đang tải…</div>;

  const k = data.kpi;
  const m = data.spuMeta || {};
  const trend = data.trend || {};
  const compareHint = trend.label || 'vs kỳ trước';
  const dtPct = trend.dt?.pct;
  const dtUp = dtPct != null && dtPct >= 0;
  const pkIn = (m.byPk || [])
    .filter((r) => r.tinh_vao_tong !== false)
    .slice()
    .sort((a, b) => (Number(b.so_ma) || 0) - (Number(a.so_ma) || 0));
  return (
    <div className={`page-stack overview-page${loading ? ' is-loading' : ''}`}>
      <div className="kpi-row kpi-row-8">
        <SparkKpi
          label="Tổng SPU"
          icon={Ico.box}
          value={fmt.num(k.so_spu)}
          color="#5b4cdb"
          delta={trend.so_spu?.delta}
          deltaSuffix="SPU"
          spark={trend.so_spu?.spark || []}
          compareHint={compareHint}
        />
        <SparkKpi
          label="Doanh thu"
          icon={Ico.money}
          value={fmt.money(k.dt)}
          color="#5b4cdb"
          pct={trend.dt?.pct}
          spark={trend.dt?.spark || []}
          compareHint={compareHint}
        />
        <SparkKpi
          label="Đơn chốt"
          icon={Ico.cart}
          value={fmt.num(k.don)}
          color="#3b82f6"
          pct={trend.don?.pct}
          spark={trend.don?.spark || []}
          compareHint={compareHint}
        />
        <SparkKpi
          label="Số lượng bán"
          icon={Ico.tag}
          value={fmt.num(k.sl)}
          color="#0f766e"
          pct={trend.sl?.pct}
          spark={trend.sl?.spark || []}
          compareHint={compareHint}
        />
        <SparkKpi
          label="Giá trị TB/đơn"
          icon={Ico.money}
          value={fmt.money(k.tb_don)}
          color="#5b4cdb"
          pct={trend.tb_don?.pct}
          spark={trend.tb_don?.spark || []}
          compareHint={compareHint}
        />
        <SparkKpi
          label="DT mã trung gian"
          icon={Ico.warn}
          tone="warn"
          value={fmt.money(k.dt_trung_gian)}
          color="#ea580c"
          pct={trend.dt_trung_gian?.pct}
          spark={trend.dt_trung_gian?.spark || []}
          compareHint={compareHint}
        />
        <Kpi label="SL quá hạn" value={fmt.num(k.sl_qua_han)} tone="danger" icon={Ico.warn} />
        <Kpi label="Hàng đang về" value={fmt.num(k.hang_dang_ve)} tone="ok" icon={Ico.truck} />
      </div>
      <div className="grid-3">
        <div className="card">
          <h2>Doanh thu theo kho</h2>
          <ChartCanvas draw={drawKho} />
        </div>
        <div className="card overview-ma-card">
          <h2>Tỷ trọng mã cũ và mã mới</h2>
          <ChartCanvas draw={drawMa} />
        </div>
        <div className="card">
          <h2>Doanh thu theo ngày</h2>
          <ChartCanvas draw={drawDay} />
        </div>
      </div>
      <div className="grid-3 overview-tables">
        <div className="card">
          <h2>Chi tiết theo kho</h2>
          <DataTable
            rows={data.byKho}
            columns={[
              { key: 'kho', label: 'Kho' },
              {
                key: 'dt',
                label: 'Doanh thu',
                className: 'num',
                sort: true,
                sortValue: (r) => r.dt,
                render: (r) => fmt.money(r.dt),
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
                key: 'sl',
                label: 'SL',
                className: 'num',
                sort: true,
                sortValue: (r) => r.sl,
                render: (r) => fmt.num(r.sl),
              },
              {
                key: 'tb_don',
                label: 'TB/đơn',
                className: 'num',
                sort: true,
                sortValue: (r) => r.tb_don,
                render: (r) => fmt.money(r.tb_don),
              },
            ]}
          />
        </div>
        <div className="card overview-spu-card">
          <h2>Phân khúc SPU</h2>
          <div className="overview-spu-split">
            <div className="overview-spu-donut">
              <ChartCanvas draw={drawSpuPk} />
            </div>
            <ul className="overview-spu-legend">
              {pkIn.map((r) => {
                const on = pkFocus === r.phan_khuc;
                const color = PK_COLORS[r.phan_khuc] || '#94a3b8';
                return (
                  <li key={r.phan_khuc}>
                    <button
                      type="button"
                      className={`overview-spu-leg${on ? ' on' : ''}`}
                      onClick={() => setPkFocus((cur) => (cur === r.phan_khuc ? null : r.phan_khuc))}
                    >
                      <span className="overview-spu-left">
                        <i className="overview-spu-dot" style={{ background: color }} aria-hidden />
                        <span className="overview-spu-name">{r.phan_khuc}</span>
                      </span>
                      <span className="overview-spu-count num">{fmt.num(r.so_ma)}</span>
                    </button>
                  </li>
                );
              })}
              {!pkIn.length ? <li className="muted">Không có dữ liệu</li> : null}
            </ul>
          </div>
        </div>
        <div className="card overview-highlight">
          <div className="overview-hi-label">Doanh thu kỳ này</div>
          <div className="overview-hi-value">{fmt.money(k.dt)}</div>
          <div className={`overview-hi-delta${dtPct == null ? '' : dtUp ? ' up' : ' down'}`}>
            {dtPct == null ? (
              '—'
            ) : (
              <>
                <span className="overview-hi-main">
                  {dtUp ? '↑' : '↓'} {dtUp ? '+' : ''}
                  {fmt.pct(dtPct).replace('%', '')}%
                </span>
                <span className="overview-hi-hint">{compareHint}</span>
              </>
            )}
          </div>
          <div className="overview-hi-sub muted">
            {fmt.num(k.don)} đơn · TB/đơn {fmt.money(k.tb_don)}
          </div>
        </div>
      </div>

      {pkFocus ? (
        <div className="card overview-pk-detail">
          <div className="table-card-head">
            <h2>
              Danh sách SPU · <BadgePk pk={pkFocus} /> (
              {pkLoading && !pkDetail ? '…' : fmt.num(pkDetail?.rows?.length ?? pkDetail?.so_ma ?? 0)})
            </h2>
          </div>
          {pkError ? <div className="error">{pkError}</div> : null}
          {pkLoading && !pkDetail ? <div className="loading">Đang tải danh sách SPU…</div> : null}
          {pkDetail ? (
            <DataTable
              searchPlaceholder="Tìm SPU…"
              rows={pkDetail.rows || []}
              columns={[
                {
                  key: 'spu_key',
                  label: 'SPU',
                  search: true,
                  sort: true,
                  sortValue: (r) => r.spu_key,
                },
                { key: 'ten_san_pham', label: 'Tên SP' },
                {
                  key: 'sl_30_ngay',
                  label: 'SL cửa sổ',
                  className: 'num',
                  sort: true,
                  sortValue: (r) => r.sl_30_ngay,
                  render: (r) => fmt.num(r.sl_30_ngay),
                },
                {
                  key: 'ngay_nhap_dau',
                  label: 'Ngày nhập',
                  sort: true,
                  sortValue: (r) => r.ngay_nhap_dau || '',
                  render: (r) => r.ngay_nhap_dau || '—',
                },
                {
                  key: 'ngay_tao_ma',
                  label: 'Ngày tạo',
                  sort: true,
                  sortValue: (r) => r.ngay_tao_ma || '',
                  render: (r) => r.ngay_tao_ma || '—',
                },
                {
                  key: 'ton',
                  label: 'Tồn',
                  className: 'num',
                  sort: true,
                  sortValue: (r) => r.ton,
                  render: (r) => fmt.num(r.ton),
                },
                { key: 'ly_do', label: 'Tiêu chí xếp' },
              ]}
            />
          ) : null}
        </div>
      ) : null}

      <div className="card overview-bo-card">
        <div className="overview-bo-head">
          <h2>
            Danh sách đang bỏ ({fmt.num((m.bo || []).length)})
          </h2>
          <div className="spu-lookup spu-lookup-inline">
            <label className="muted">Tra mã</label>
            <input
              type="text"
              placeholder="C500391"
              value={lookup}
              onChange={(e) => setLookup(e.target.value)}
            />
          </div>
        </div>
        {lookupHtml ? <div className="spu-lookup-result muted">{lookupHtml}</div> : null}
        <DataTable
          rows={m.bo || []}
          columns={[
            {
              key: 'spu_key',
              label: 'SPU',
              render: (r) => (
                <>
                  {r.spu_key}
                  {r.bo_thu_cong ? (
                    <>
                      {' '}
                      <span className="tag-danger">thủ công</span>
                    </>
                  ) : null}
                </>
              ),
            },
            { key: 'ten_san_pham', label: 'Tên' },
            { key: 'loai_ma', label: 'Loại mã' },
            {
              key: 'dt',
              label: 'Doanh số',
              className: 'num',
              sort: true,
              sortValue: (r) => r.dt,
              render: (r) => fmt.money(r.dt),
            },
          ]}
        />
      </div>
    </div>
  );
}

export default memo(Overview);
