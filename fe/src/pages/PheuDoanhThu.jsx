import { memo, useCallback, useMemo, useState } from 'react';
import { useChartFilter } from '../lib/chartFilter';
import { useApi } from '../lib/useApi';
import { fmt } from '../lib/format';
import { bar, multiLine } from '../lib/charts';
import ChartCanvas from '../components/ChartCanvas';
import DataTable from '../components/DataTable';
import FunnelVisual from '../components/FunnelVisual';
import PheuBridgeWaterfall from '../components/PheuBridgeWaterfall';
import SparkKpi from '../components/SparkKpi';

const TIP_PHAT_SINH =
  'Đếm theo ngày phát sinh từng bước, có thể >100% do đơn xuất kỳ trước, giao thành công kỳ này.';
const TIP_PCT_TC_SPU =
  'DT thành công / DT chốt — hai bước có thể không cùng nhóm đơn (chế độ ngày phát sinh).';
const TIP_CHUA_XUAT =
  'Đơn chốt trong kỳ chưa có ngày xuất. DT = tổng tiền đơn (có thể khác DT chốt analytics).';

function rateBar(pct, tone = 'navy') {
  const w = Math.max(0, Math.min(100, (Number(pct) || 0) * 100));
  return (
    <div className="kpi-bar">
      <div className={`kpi-bar-fill tone-${tone}`} style={{ width: `${w}%` }} />
    </div>
  );
}

/** Chuẩn hoá lead_time (object mới hoặc mảng cũ 0..15). */
function normalizeLead(raw) {
  if (!raw) {
    return { buckets: [], median_days: null, pct_le_2: null, pct_le_5: null, don_ge_6: 0, don_total: 0 };
  }
  if (!Array.isArray(raw) && Array.isArray(raw.buckets)) return raw;

  const rows = Array.isArray(raw) ? raw : [];
  const byDay = new Map(rows.map((r) => [Number(r.days), r]));
  const take = (from, to) => {
    let don = 0;
    let dt = 0;
    for (let d = from; d <= to; d += 1) {
      const hit = byDay.get(d);
      if (!hit) continue;
      don += Number(hit.don) || 0;
      dt += Number(hit.dt) || 0;
    }
    return { don, dt };
  };
  const buckets = [
    ...[0, 1, 2, 3, 4, 5].map((d) => {
      const hit = byDay.get(d) || {};
      return { key: String(d), label: String(d), don: hit.don || 0, dt: hit.dt || 0, tail: false };
    }),
    { key: '6-9', label: '6-9', ...take(6, 9), tail: true },
    { key: '10-14', label: '10-14', ...take(10, 14), tail: true },
    { key: '15+', label: '15+', ...take(15, 40), tail: true },
  ];
  const don_total = buckets.reduce((s, b) => s + (b.don || 0), 0);
  const sumTo = (max) => buckets.filter((b) => !b.tail && Number(b.key) <= max).reduce((s, b) => s + b.don, 0);
  const don_ge_6 = buckets.filter((b) => b.tail).reduce((s, b) => s + b.don, 0);
  return {
    buckets,
    median_days: null,
    pct_le_2: don_total ? sumTo(2) / don_total : null,
    pct_le_5: don_total ? sumTo(5) / don_total : null,
    don_ge_6,
    don_total,
  };
}

function PheuDoanhThu({ filters, doTheo = 'phat_sinh' }) {
  const applyChartFilter = useChartFilter();
  const [tableMode, setTableMode] = useState('kho');
  const apiFilters = useMemo(() => ({ ...filters, do_theo: doTheo }), [filters, doTheo]);
  const { data, error, loading } = useApi('/api/pheu-doanh-thu', apiFilters, { skipCache: true });

  const drawDaily = useCallback(
    (canvas) => {
      if (!data?.daily?.length) return;
      multiLine(
        canvas,
        data.daily.map((r) => r.ngay),
        [
          { label: 'Chốt', values: data.daily.map((r) => r.dt_chot), color: '#5b4cdb' },
          { label: 'Xuất', values: data.daily.map((r) => r.dt_xuat), color: '#3b82f6' },
          { label: 'Thành công', values: data.daily.map((r) => r.dt_thanh_cong), color: '#22c55e' },
        ],
        { onClick: (label) => applyChartFilter({ day: label }) }
      );
    },
    [data, applyChartFilter]
  );

  const drawChoXuatAge = useCallback(
    (canvas) => {
      const rows = data?.chuaXuatByAge || [];
      if (!rows.length) return;
      const selected = filters.tuoi_cho && filters.tuoi_cho !== 'All' ? filters.tuoi_cho : '';
      bar(
        canvas,
        rows.map((r) => r.label),
        rows.map((r) => r.don),
        {
          format: 'num',
          colors: rows.map((r) =>
            selected ? (r.bucket === selected ? '#252e80' : '#c7d2fe') : '#5b4cdb'
          ),
          maxBarThickness: 40,
          onClick: (_label, i) => {
            const bucket = rows[i]?.bucket;
            if (bucket) applyChartFilter({ tuoi_cho: bucket });
          },
        }
      );
    },
    [data, filters.tuoi_cho, applyChartFilter]
  );

  const drawLead = useCallback(
    (canvas) => {
      const rows = normalizeLead(data?.lead_time_xuat_tc).buckets || [];
      if (!rows.length) return;
      const selected = filters.lead_bucket && filters.lead_bucket !== 'All' ? filters.lead_bucket : '';
      bar(
        canvas,
        rows.map((r) => r.label),
        rows.map((r) => r.don),
        {
          format: 'num',
          colors: rows.map((r) => {
            if (selected) return r.key === selected ? '#252e80' : '#cbd5e1';
            return r.tail ? '#cbd5e1' : '#3b82f6';
          }),
          hideDatalabels: true,
          maxBarThickness: 36,
          onClick: (_label, i) => {
            const key = rows[i]?.key;
            if (key) applyChartFilter({ lead_bucket: key });
          },
        }
      );
    },
    [data, filters.lead_bucket, applyChartFilter]
  );

  if (error && !data) return <div className="error">{error}</div>;
  if (!data) return <div className="loading">Đang tải…</div>;
  const k = data.kpi || {};
  const trend = data.trend || {};
  const compareHint = trend.label || 'vs kỳ trước';
  const isPhatSinh = doTheo === 'phat_sinh';
  const bridge = data.bridge_xuat_tc;
  const chuaTong = data.chuaXuatTong || {
    don: (data.chuaXuatByStatus || []).reduce((s, r) => s + (r.don || 0), 0),
    dt: (data.chuaXuatByStatus || []).reduce((s, r) => s + (r.dt || 0), 0),
  };
  const lead = normalizeLead(data.lead_time_xuat_tc);
  const leadMeta = {
    median_days: lead.median_days,
    pct_le_2: lead.pct_le_2,
    pct_le_5: lead.pct_le_5,
    don_ge_6: lead.don_ge_6,
    don_total: lead.don_total,
  };

  const funnelStages = [
    {
      key: 'chot',
      label: 'chốt',
      title: 'DT chốt',
      dt: k.dt_chot || 0,
      don: k.don_chot || 0,
      pct_tren: 1,
    },
    {
      key: 'xuat',
      label: 'xuất',
      title: 'DT xuất',
      dt: k.dt_xuat || 0,
      don: k.don_xuat || 0,
      pct_tren: k.ty_le_xuat_chot,
      pct_don: k.ty_le_xuat_chot_don,
    },
    {
      key: 'thanh_cong',
      label: 'thành công',
      title: 'DT thành công',
      dt: k.dt_thanh_cong || 0,
      don: k.don_thanh_cong || 0,
      pct_tren: k.ty_le_tc_xuat,
      pct_don: k.ty_le_tc_xuat_don,
    },
  ];

  const chuaTc = bridge?.xuat_trong_ky_chua_tc;
  const funnelDrops = [
    chuaTong.don > 0 || chuaTong.dt > 0
      ? {
          dt: chuaTong.dt,
          don: chuaTong.don,
          label: 'Đơn chốt chưa xuất',
          tip: TIP_CHUA_XUAT,
          hint: isPhatSinh ? 'Chốt trong kỳ · chưa xuất' : 'Chờ hàng, Chờ xử lý…',
          filterKey: 'pheu_buoc:chot',
        }
      : null,
    chuaTc && (chuaTc.don > 0 || chuaTc.dt > 0)
      ? {
          dt: chuaTc.dt,
          don: chuaTc.don,
          label: 'Xuất trong kỳ, chưa TC',
          hint: 'Từ cầu nối Xuất→TC (không lấy hiệu hai bước phễu)',
          filterKey: 'cau_noi:xuat_trong_ky_chua_tc',
        }
      : !isPhatSinh && (k.don_xuat || 0) > (k.don_thanh_cong || 0)
        ? {
            dt: Math.max(0, (k.dt_xuat || 0) - (k.dt_thanh_cong || 0)),
            don: Math.max(0, (k.don_xuat || 0) - (k.don_thanh_cong || 0)),
            label: 'Xuất rồi chưa TC',
            hint: 'Cùng cohort nhóm đơn',
            filterKey: 'pheu_buoc:xuat',
          }
        : null,
  ];

  const spuCols = [
    {
      key: 'spu_key',
      label: 'SPU',
      search: true,
      render: (r) => (
        <button type="button" className="linkish" onClick={() => applyChartFilter({ spu: r.spu_key })}>
          {r.spu_key}
          {r.cho_hang_po ? <span className="tag-po"> chờ hàng PO</span> : null}
        </button>
      ),
    },
    { key: 'ten_san_pham', label: 'Tên SP' },
    {
      key: 'dt_chot',
      label: 'DT chốt',
      className: 'num',
      sort: true,
      sortValue: (r) => r.dt_chot,
      render: (r) => fmt.moneyFull(r.dt_chot),
    },
    {
      key: 'dt_xuat',
      label: 'DT xuất',
      className: 'num',
      sort: true,
      sortValue: (r) => r.dt_xuat,
      render: (r) => fmt.moneyFull(r.dt_xuat),
    },
    {
      key: 'dt_thanh_cong',
      label: 'DT TC',
      className: 'num',
      sort: true,
      sortValue: (r) => r.dt_thanh_cong,
      render: (r) => fmt.moneyFull(r.dt_thanh_cong),
    },
    {
      key: 'ty_le_tc',
      label: '% TC',
      tip: TIP_PCT_TC_SPU,
      className: 'num',
      sort: true,
      sortValue: (r) => r.ty_le_tc,
      render: (r) => fmt.pct(r.ty_le_tc),
    },
    {
      key: 'dt_hoan',
      label: '% hoàn',
      className: 'num',
      sort: true,
      sortValue: (r) => (r.dt_chot ? r.dt_hoan / r.dt_chot : null),
      render: (r) => fmt.pct(r.dt_chot ? r.dt_hoan / r.dt_chot : null),
    },
  ];

  const khoCols = [
    {
      key: 'kho',
      label: 'Kho',
      render: (r) => (
        <button type="button" className="linkish" onClick={() => applyChartFilter({ kho: r.kho })}>
          {r.kho}
        </button>
      ),
    },
    {
      key: 'dt_chot',
      label: 'DT chốt',
      className: 'num',
      sort: true,
      sortValue: (r) => r.dt_chot,
      render: (r) => fmt.moneyFull(r.dt_chot),
    },
    {
      key: 'dt_xuat',
      label: 'DT xuất',
      className: 'num',
      sort: true,
      sortValue: (r) => r.dt_xuat,
      render: (r) => fmt.moneyFull(r.dt_xuat),
    },
    {
      key: 'dt_thanh_cong',
      label: 'DT TC',
      className: 'num',
      sort: true,
      sortValue: (r) => r.dt_thanh_cong,
      render: (r) => fmt.moneyFull(r.dt_thanh_cong),
    },
    {
      key: 'ty_le_tc',
      label: '% TC',
      tip: TIP_PCT_TC_SPU,
      className: 'num',
      sort: true,
      sortValue: (r) => r.ty_le_tc,
      render: (r) => fmt.pct(r.ty_le_tc),
    },
    {
      key: 'dt_hoan',
      label: '% hoàn',
      className: 'num',
      sort: true,
      sortValue: (r) => (r.dt_chot ? r.dt_hoan / r.dt_chot : null),
      render: (r) => fmt.pct(r.dt_chot ? r.dt_hoan / r.dt_chot : null),
    },
  ];

  return (
    <div className={`page-stack pheo-page${loading ? ' is-loading' : ''}`}>
      <div className="kpi-row kpi-row-5">
        <SparkKpi
          label="DT chốt"
          icon="▦"
          value={fmt.money(k.dt_chot)}
          sub={`${fmt.num(k.don_chot)} đơn`}
          color="#5b4cdb"
          pct={trend.chot?.pct}
          spark={trend.chot?.spark || []}
          compareHint={compareHint}
        />
        <SparkKpi
          label="DT xuất"
          icon="↗"
          value={fmt.money(k.dt_xuat)}
          sub={`${fmt.num(k.don_xuat)} đơn`}
          color="#3b82f6"
          pct={trend.xuat?.pct}
          spark={trend.xuat?.spark || []}
          compareHint={compareHint}
        />
        <SparkKpi
          label="DT thành công"
          icon="✓"
          tone="ok"
          value={fmt.money(k.dt_thanh_cong)}
          sub={`${fmt.num(k.don_thanh_cong)} đơn`}
          color="#22c55e"
          pct={trend.thanh_cong?.pct}
          spark={trend.thanh_cong?.spark || []}
          compareHint={compareHint}
        />
        <div className="kpi">
          <div className="kpi-head">
            <span className="label">
              Tỷ lệ xuất/chốt
              {isPhatSinh ? (
                <span className="kpi-tip" title={TIP_PHAT_SINH}>
                  ⓘ
                </span>
              ) : null}
            </span>
            <span className="kpi-ico" aria-hidden>
              %
            </span>
          </div>
          <div className="value">DT {fmt.pct(k.ty_le_xuat_chot)}</div>
          <div className="kpi-sub">đơn {fmt.pct(k.ty_le_xuat_chot_don)}</div>
          {rateBar(k.ty_le_xuat_chot, 'navy')}
        </div>
        <div className="kpi">
          <div className="kpi-head">
            <span className="label">
              Tỷ lệ thành công/xuất
              {isPhatSinh ? (
                <span className="kpi-tip" title={TIP_PHAT_SINH}>
                  ⓘ
                </span>
              ) : null}
            </span>
            <span className="kpi-ico" aria-hidden>
              %
            </span>
          </div>
          <div className="value">DT {fmt.pct(k.ty_le_tc_xuat)}</div>
          <div className="kpi-sub">đơn {fmt.pct(k.ty_le_tc_xuat_don)}</div>
          {rateBar(k.ty_le_tc_xuat, 'ok')}
        </div>
      </div>

      <div className="grid-2 pheo-mid">
        <div className="card">
          <FunnelVisual
            stages={funnelStages}
            drops={isPhatSinh && data.funnel_split ? [] : funnelDrops}
            split={data.funnel_split || null}
            layout={isPhatSinh && data.funnel_split ? 'split' : isPhatSinh ? 'columns' : 'funnel'}
            activeKey={
              filters.pheu_buoc && filters.pheu_buoc !== 'All'
                ? filters.pheu_buoc
                : filters.cau_noi && filters.cau_noi !== 'All'
                  ? filters.cau_noi
                  : ''
            }
            onStageClick={(key) => applyChartFilter({ pheo_buoc: key })}
            onDropClick={(filterKey) => {
              const [fk, fv] = String(filterKey).split(':');
              if (fk && fv) applyChartFilter({ [fk]: fv });
            }}
          />
        </div>
        <div className="card">
          <h2>Tuổi đơn chốt chưa xuất</h2>
          <p className="muted pheo-bridge-hint">
            {fmt.num(chuaTong.don)} đơn · {fmt.money(chuaTong.dt)}
            {filters.tuoi_cho && filters.tuoi_cho !== 'All' ? ' · đang lọc' : ''}
          </p>
          <ChartCanvas draw={drawChoXuatAge} />
        </div>
      </div>

      {isPhatSinh && bridge ? <PheuBridgeWaterfall bridge={bridge} filters={filters} /> : null}

      <div className="grid-2 pheo-charts-row">
        <div className="card pheo-day">
          <h2>Doanh thu theo ngày</h2>
          <ChartCanvas draw={drawDaily} />
        </div>
        <div className="card pheo-lead">
          <h2>Số ngày từ xuất đến thành công</h2>
          <div className="pheo-lead-kpis">
            <div className="pheo-lead-kpi">
              <div className="pheo-lead-kpi-label">Trung vị</div>
              <div className="pheo-lead-kpi-value">
                {leadMeta.median_days != null ? `${Number(leadMeta.median_days).toFixed(0)} ngày` : '—'}
              </div>
            </div>
            <div className="pheo-lead-kpi">
              <div className="pheo-lead-kpi-label">≤ 2 ngày</div>
              <div className="pheo-lead-kpi-value">{fmt.pct(leadMeta.pct_le_2)}</div>
            </div>
            <div className="pheo-lead-kpi">
              <div className="pheo-lead-kpi-label">≤ 5 ngày</div>
              <div className="pheo-lead-kpi-value ok">{fmt.pct(leadMeta.pct_le_5)}</div>
            </div>
            <div className="pheo-lead-kpi">
              <div className="pheo-lead-kpi-label">≥ 6 ngày</div>
              <div className="pheo-lead-kpi-value warn">{fmt.num(leadMeta.don_ge_6)} đơn</div>
            </div>
          </div>
          <div className="pheo-lead-legend muted">
            <span>
              <i className="pheo-lead-swatch ok" /> 0–5 ngày
            </span>
            <span>
              <i className="pheo-lead-swatch tail" /> ≥ 6 ngày
            </span>
            {filters.lead_bucket && filters.lead_bucket !== 'All' ? <span>Đang lọc</span> : null}
          </div>
          <ChartCanvas draw={drawLead} />
        </div>
      </div>

      <div className="card table-card">
        <div className="table-card-head">
          <h2>Theo {tableMode === 'spu' ? 'SPU' : 'Kho'}</h2>
          <div className="seg">
            <button
              type="button"
              className={`seg-btn ${tableMode === 'kho' ? 'on' : ''}`}
              onClick={() => setTableMode('kho')}
            >
              Kho
            </button>
            <button
              type="button"
              className={`seg-btn ${tableMode === 'spu' ? 'on' : ''}`}
              onClick={() => setTableMode('spu')}
            >
              SPU
            </button>
          </div>
        </div>
        <DataTable
          searchPlaceholder={tableMode === 'spu' ? 'Tìm SPU…' : 'Tìm kho…'}
          rows={tableMode === 'spu' ? data.bySpu || [] : data.byKho || []}
          columns={tableMode === 'spu' ? spuCols : khoCols}
        />
      </div>
    </div>
  );
}

export default memo(PheuDoanhThu);
