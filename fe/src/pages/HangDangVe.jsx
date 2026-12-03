import { memo, useCallback, useMemo } from 'react';
import { useChartFilter } from '../lib/chartFilter';
import { useApi } from '../lib/useApi';
import { fmt } from '../lib/format';
import { bar, doughnut } from '../lib/charts';
import BadgePk from '../components/BadgePk';
import ChartCanvas from '../components/ChartCanvas';
import DataTable from '../components/DataTable';
import Kpi from '../components/Kpi';

const Ico = {
  po: (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />
    </svg>
  ),
  clock: (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </svg>
  ),
  pct: (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <path d="m19 5-14 14M6.5 8.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM17.5 19.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z" />
    </svg>
  ),
  box: (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
    </svg>
  ),
};

function etaClass(flag) {
  if (flag === 'Quá hạn') return 'eta-qh';
  if (flag === 'Sắp đến hạn') return 'eta-sh';
  return 'eta-ch';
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

function HangDangVe({ filters }) {
  const applyChartFilter = useChartFilter();
  const { data, error, loading } = useApi('/api/hang-dang-ve', filters);

  const rows = data?.rows || [];
  const slHeat = useMemo(() => heatStyle(rows, 'dang_ve', [15, 118, 110]), [rows]);
  const selectedEta = filters.flag_eta && filters.flag_eta !== 'All' ? filters.flag_eta : '';

  const drawEta = useCallback(
    (canvas) => {
      if (!data) return;
      const k = data.kpi || {};
      doughnut(
        canvas,
        ['Quá hạn', 'Sắp đến hạn', 'Còn hạn'],
        [k.qua_han, k.sap_han, k.con_han],
        ['#dc2626', '#ea580c', '#16a34a'],
        {
          format: 'num',
          legendNamesOnly: true,
          onClick: (label) => applyChartFilter({ flag_eta: label }),
        }
      );
    },
    [data, applyChartFilter]
  );

  const drawSpu = useCallback(
    (canvas) => {
      if (!data?.bySpu?.length) return;
      bar(
        canvas,
        data.bySpu.map((r) => r.spu_key),
        data.bySpu.map((r) => r.sl),
        {
          horizontal: true,
          color: '#0f766e',
          format: 'num',
          maxBarThickness: 22,
          borderRadius: 4,
          categoryPercentage: 0.9,
          barPercentage: 0.92,
          hideXGrid: true,
          padTop: 0,
          padBottom: 0,
          padLeft: 0,
          padRight: 28,
          onClick: (label) => applyChartFilter({ spu: label }),
        }
      );
    },
    [data, applyChartFilter]
  );

  if (error && !data) return <div className="error">{error}</div>;
  if (!data) return <div className="loading">Đang tải…</div>;

  const k = data.kpi || {};
  const etaCards = [
    { key: 'Quá hạn', label: 'Quá hạn', value: k.qua_han, tone: 'danger' },
    { key: 'Sắp đến hạn', label: 'Sắp hạn ≤7n', value: k.sap_han, tone: 'warn' },
    { key: 'Còn hạn', label: 'Còn hạn', value: k.con_han, tone: 'ok' },
  ];

  return (
    <div className={`hdv-page page-stack${loading ? ' is-loading' : ''}`}>
      <div className="kpi-row kpi-row-4">
        <Kpi label="Số PO" icon={Ico.po} value={fmt.num(k.so_po)} tip="PO còn thiếu hàng (đang về > 0)." />
        <Kpi
          label="Lead time TB"
          icon={Ico.clock}
          value={k.lead_time_tb != null ? `${fmt.num(k.lead_time_tb, 1)} ngày` : '—'}
          tip="Trung bình (hạn giao − ngày đặt) trên PO có đặt hàng."
        />
        <Kpi
          label="Tỷ lệ nhận / đặt"
          icon={Ico.pct}
          value={fmt.pct(k.ty_le_nhan)}
          tip="Tổng đã nhận / tổng đặt trên toàn PO."
        />
        <Kpi
          label="Hàng đang về"
          icon={Ico.box}
          tone="ok"
          value={fmt.num(k.dang_ve)}
          sub={`QH ${fmt.num(k.qua_han)} · SH ${fmt.num(k.sap_han)} · CH ${fmt.num(k.con_han)}`}
        />
      </div>

      <div className="hdv-eta-row">
        {etaCards.map((c) => {
          const on = selectedEta === c.key;
          return (
            <button
              key={c.key}
              type="button"
              className={`hdv-eta-card tone-${c.tone}${on ? ' on' : ''}`}
              onClick={() => applyChartFilter({ flag_eta: c.key })}
            >
              <span className="hdv-eta-lab">{c.label}</span>
              <span className="hdv-eta-val">{fmt.num(c.value)}</span>
            </button>
          );
        })}
      </div>

      <div className="grid-2 hdv-charts">
        <div className="card">
          <h2>Theo hạn ETA</h2>
          <ChartCanvas draw={drawEta} className="hdv-chart" />
        </div>
        <div className="card">
          <h2>Top SPU đang về</h2>
          <ChartCanvas draw={drawSpu} className="hdv-chart" />
        </div>
      </div>

      <div className="card table-card hdv-detail">
        <div className="table-card-head">
          <h2>Chi tiết PO</h2>
          <span className="muted hdv-table-count">{fmt.num(rows.length)} dòng</span>
        </div>
        <DataTable
          searchPlaceholder="Tìm PO / SPU / SKU…"
          wrapClassName="hdv-table"
          rows={rows}
          columns={[
            {
              key: 'flag_eta',
              label: 'ETA',
              render: (r) => <span className={`badge ${etaClass(r.flag_eta)}`}>{r.flag_eta}</span>,
            },
            { key: 'han_giao', label: 'Hạn giao' },
            {
              key: 'ma_po',
              label: 'Mã PO',
              search: true,
              searchValue: (r) => `${r.ma_po || ''} ${r.spu_key || ''} ${r.sku || ''}`,
            },
            { key: 'spu_key', label: 'SPU', search: true },
            { key: 'sku', label: 'SKU', search: true },
            {
              key: 'phan_khuc',
              label: 'PK',
              render: (r) => <BadgePk pk={r.phan_khuc} />,
            },
            {
              key: 'dang_ve',
              label: 'Đang về',
              className: 'num heat-cell',
              sort: true,
              sortValue: (r) => r.dang_ve,
              cellStyle: slHeat,
              render: (r) => fmt.num(r.dang_ve),
            },
            { key: 'nha_cung_cap', label: 'NCC' },
          ]}
        />
      </div>
    </div>
  );
}

export default memo(HangDangVe);
