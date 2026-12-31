import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { useChartFilter } from '../lib/chartFilter';
import { getCurrentProject } from '../lib/api';
import { useApi } from '../lib/useApi';
import { fmt } from '../lib/format';
import { bar, multiLine } from '../lib/charts';
import ChartCanvas from '../components/ChartCanvas';
import DataTable from '../components/DataTable';
import FunnelVisual from '../components/FunnelVisual';
import PheuBridgeWaterfall, { PheuBridgeOrders } from '../components/PheuBridgeWaterfall';
import SparkKpi from '../components/SparkKpi';
import KpiGhiChu from '../components/KpiGhiChu';
import PageLoading, { RefetchOverlay } from '../components/PageLoading';

const TUOI_LABEL = {
  '0-3': '0–3 ngày',
  '4-7': '4–7 ngày',
  '8-14': '8–14 ngày',
  '15-30': '15–30 ngày',
  '>30': '>30 ngày',
};

const TIP_PHAT_SINH =
  'Đếm theo ngày phát sinh từng bước, có thể >100% do đơn xuất kỳ trước, giao thành công kỳ này.';
const TIP_PCT_TC_SPU =
  'Số đơn thành công / số đơn chốt — hai bước có thể không cùng nhóm đơn (chế độ ngày phát sinh).';
const TIP_CHUA_XUAT =
  'Đơn trong kỳ (trừ hủy/hoàn) chưa có ngày xuất.';

/** Palette đồng bộ phễu mock. */
const C = {
  chot: '#1a4db3',
  xuat: '#0095f6',
  tc: '#00a86b',
  chotSoft: '#93c5fd',
  xuatSoft: '#bae6fd',
  mute: '#cbd5e1',
};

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
  const { data, error, loading, refreshing } = useApi('/api/pheu-doanh-thu', apiFilters);
  const tuoiCho = filters.tuoi_cho && filters.tuoi_cho !== 'All' ? filters.tuoi_cho : '';

  useEffect(() => {
    if (tuoiCho) setTableMode('spu');
  }, [tuoiCho]);

  const drawDaily = useCallback(
    (canvas) => {
      if (!data?.daily?.length) return;
      multiLine(
        canvas,
        data.daily.map((r) => r.ngay),
        [
          { label: 'DT chốt', values: data.daily.map((r) => r.dt_chot), color: C.chot },
          { label: 'Xuất', values: data.daily.map((r) => r.dt_xuat), color: C.xuat },
          { label: 'Thành công', values: data.daily.map((r) => r.dt_thanh_cong), color: C.tc },
        ],
        {
          tension: 0.2,
          softFill: false,
          varyDash: false,
          onClick: (label) => applyChartFilter({ day: label }),
        }
      );
    },
    [data, applyChartFilter]
  );

  const drawChoXuatAge = useCallback(
    (canvas) => {
      const rows = (data?.chuaXuatByAge || []).filter((r) => Number(r.don) > 0);
      if (!rows.length) return;
      const selected = filters.tuoi_cho && filters.tuoi_cho !== 'All' ? filters.tuoi_cho : '';
      bar(
        canvas,
        rows.map((r) => r.label),
        rows.map((r) => r.don),
        {
          format: 'num',
          colors: rows.map((r) =>
            selected ? (r.bucket === selected ? C.chot : C.chotSoft) : C.chot
          ),
          maxBarThickness: 44,
          borderRadius: { topLeft: 6, topRight: 6, bottomLeft: 0, bottomRight: 0 },
          categoryPercentage: 0.7,
          barPercentage: 0.82,
          padTop: 16,
          padBottom: 2,
          padLeft: 2,
          padRight: 6,
          hideXGrid: true,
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
      const rows = (normalizeLead(data?.lead_time_xuat_tc).buckets || []).filter(
        (r) => Number(r.don) > 0
      );
      if (!rows.length) return;
      const selected = filters.lead_bucket && filters.lead_bucket !== 'All' ? filters.lead_bucket : '';
      bar(
        canvas,
        rows.map((r) => r.label),
        rows.map((r) => r.don),
        {
          format: 'num',
          colors: rows.map((r) => {
            if (selected) return r.key === selected ? C.xuat : C.mute;
            return r.tail ? C.mute : C.xuat;
          }),
          maxBarThickness: 52,
          borderRadius: 8,
          categoryPercentage: 0.9,
          barPercentage: 0.95,
          hideGrid: true,
          padTop: 18,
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
  if (!data) {
    if (loading) return <PageLoading />;
    return <div className="loading">Không có dữ liệu.</div>;
  }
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
      title: 'Đơn xuất',
      dt: k.dt_xuat || 0,
      don: k.don_xuat || 0,
      pct_tren: k.ty_le_xuat_chot,
    },
    {
      key: 'thanh_cong',
      label: 'thành công',
      title: 'Thành công',
      dt: k.dt_thanh_cong || 0,
      don: k.don_thanh_cong || 0,
      pct_tren: k.ty_le_tc_xuat,
    },
  ];

  const chuaTc = bridge?.xuat_trong_ky_chua_tc;
  const funnelDrops = [
    chuaTong.don > 0 || chuaTong.dt > 0
      ? {
          dt: chuaTong.dt,
          don: chuaTong.don,
          label: 'Đơn chưa xuất',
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

  const spuColsChuaXuat = [
    {
      key: 'spu_key',
      label: 'SPU',
      search: true,
      render: (r) => (
        <button type="button" className="linkish" title={r.spu_key} onClick={() => applyChartFilter({ spu: r.spu_key })}>
          {r.spu_key}
          {r.cho_hang_po ? <span className="tag-po"> chờ hàng PO</span> : null}
        </button>
      ),
    },
    {
      key: 'cho_ngay',
      label: 'Số ngày chờ',
      tip: 'Đơn chốt sớm nhất của mã mà chưa xuất: số ngày chờ tính đến ngày cuối bộ lọc.',
      sort: true,
      sortValue: (r) => r.cho_ngay ?? -1,
      render: (r) => (r.cho_ngay == null ? '—' : `${fmt.num(r.cho_ngay)} ngày`),
    },
    { key: 'ten_san_pham', label: 'Tên SP', cellStyle: () => ({ width: '100%' }), render: (r) => <span title={r.ten_san_pham}>{r.ten_san_pham}</span> },
    {
      key: 'don_chot',
      label: 'Số đơn',
      className: 'num',
      sort: true,
      sortValue: (r) => r.don_chot,
      render: (r) => fmt.num(r.don_chot),
    },
    {
      key: 'dt_chot',
      label: 'DT',
      className: 'num',
      sort: true,
      sortValue: (r) => r.dt_chot,
      render: (r) => fmt.moneyFull(r.dt_chot),
    },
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
      sortValue: (r) =>
        r.don_chot ? (Number(r.don_thanh_cong) || 0) / Number(r.don_chot) : null,
      render: (r) =>
        fmt.pct(r.don_chot ? (Number(r.don_thanh_cong) || 0) / Number(r.don_chot) : null),
    },
  ];

  const khoCols = [
    {
      key: 'kho',
      label: 'Kho',
      render: (r) =>
        /CẢ 2 KHO/.test(r.kho || '') ? (
          <span title="Gộp kho Nhật có VAT và không VAT. Muốn xem riêng từng kho thì chọn ở bộ lọc Kho phía trên.">
            {r.kho}
          </span>
        ) : (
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
      sortValue: (r) =>
        r.don_chot ? (Number(r.don_thanh_cong) || 0) / Number(r.don_chot) : null,
      render: (r) =>
        fmt.pct(r.don_chot ? (Number(r.don_thanh_cong) || 0) / Number(r.don_chot) : null),
    },
  ];

  return (
    <div className="page-stack pheo-page page-refetch-host">
      <RefetchOverlay show={refreshing} />
      <div className="kpi-row kpi-row-3 pheo-kpis">
        <SparkKpi
          label={<><span className="chu-dai">Doanh thu</span><span className="chu-gon">DT</span> chốt</>}
          tip={`Theo ngày tạo đơn, để nguyên lúc chốt, không trừ đơn hủy / hoàn (riêng đơn TikTok Shop, Shopee Việt Nam hủy khi chưa gửi thì không tính), đơn đổi hàng chỉ tính đơn mới. ${getCurrentProject() === 'global' ? 'Không tính hộp và dịch vụ.' : 'Tính cả hộp, dịch vụ, bảo hành; không tính phí ship.'}`}
          icon="▦"
          value={fmt.money(k.dt_chot)}
          color={C.chot}
          sub={`${fmt.num(k.don_chot)} đơn`}
          sparkStretch
          pct={trend.chot?.pct}
          spark={trend.chot?.spark || []}
          compareHint={compareHint}
        />
        <SparkKpi
          label={<><span className="chu-dai">Doanh thu</span><span className="chu-gon">DT</span> xuất</>}
          tip={
            isPhatSinh
              ? `${TIP_PHAT_SINH} Mọi đơn đã rời kho, không trừ đơn hoàn; khách đổi hàng thì tính cả hai lần xuất.`
              : 'Mọi đơn đã rời kho, không trừ đơn hoàn; khách đổi hàng thì tính cả hai lần xuất.'
          }
          icon="↗"
          value={fmt.money(k.dt_xuat)}
          color={C.xuat}
          sub={`${fmt.num(k.don_xuat)} đơn`}
          sparkStretch
          pct={trend.xuat?.pct}
          spark={trend.xuat?.spark || []}
          compareHint={compareHint}
        />
        <SparkKpi
          label={<><span className="chu-dai">Doanh thu</span><span className="chu-gon">DT</span> thành công</>}
          tip={
            isPhatSinh
              ? `${TIP_PHAT_SINH} ${getCurrentProject() === 'global' ? 'Đơn đã Hoàn thành' : 'Đơn đã giao xong, khách còn thiếu tiền vẫn tính đủ'}; khách trả hàng thì chỉ trừ món bị trả, trừ vào ngày trả.`
              : `${getCurrentProject() === 'global' ? 'Đơn đã Hoàn thành' : 'Đơn đã giao xong, khách còn thiếu tiền vẫn tính đủ'}, theo ngày giao thành công; khách trả hàng thì chỉ trừ món bị trả, trừ vào ngày trả.`
          }
          icon="✓"
          tone="ok"
          value={fmt.money(k.dt_thanh_cong)}
          color={C.tc}
          sub={`${fmt.num(k.don_thanh_cong)} đơn`}
          sparkStretch
          pct={trend.thanh_cong?.pct}
          spark={trend.thanh_cong?.spark || []}
          compareHint={compareHint}
        />
      </div>
      <KpiGhiChu label={compareHint} />

      <div className="grid-2 pheo-mid">
        <div className="card">
          <FunnelVisual
            stages={funnelStages}
            drops={funnelDrops}
            layout="dark"
            title="Phễu doanh thu"
            rateSub="(so với đơn chốt)"
            activeKey={
              filters.pheu_buoc && filters.pheu_buoc !== 'All'
                ? filters.pheu_buoc
                : filters.cau_noi === 'xuat_trong_ky' ||
                    filters.cau_noi === 'xuat_trong_ky_chua_tc'
                  ? 'xuat'
                  : filters.cau_noi === 'xuat_truoc_tc_trong_ky' ||
                      filters.cau_noi === 'tc_trong_ky'
                    ? 'thanh_cong'
                    : ''
            }
            onStageClick={(key) => applyChartFilter({ pheo_buoc: key })}
            onDropClick={(filterKey) => {
              const [fk, fv] = String(filterKey).split(':');
              if (fk && fv) applyChartFilter({ [fk]: fv });
            }}
          />
        </div>
        <div className="card pheo-age">
          <h2>Tuổi đơn chốt chưa xuất</h2>
          <p className="muted pheo-bridge-hint">
            {fmt.num(chuaTong.don)} đơn · {fmt.money(chuaTong.dt)}
            {filters.tuoi_cho && filters.tuoi_cho !== 'All' ? ' · đang lọc' : ''}
          </p>
          <ChartCanvas draw={drawChoXuatAge} className="pheo-age-chart" />
        </div>
      </div>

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

      <div className="pheo-bridge-kho-stack">
        <div className={`grid-2 pheo-bridge-kho${isPhatSinh && bridge ? '' : ' solo'}`}>
          {isPhatSinh && bridge ? <PheuBridgeWaterfall bridge={bridge} filters={filters} /> : null}
          <div className="card table-card">
            <div className="table-card-head">
              <h2>
                {tuoiCho
                  ? `SPU · chốt chưa xuất ${TUOI_LABEL[tuoiCho] || tuoiCho}`
                  : `Theo ${tableMode === 'spu' ? 'SPU' : 'Kho'}`}
              </h2>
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
              wrapClassName={tuoiCho ? 'pheo-spu-age-table' : ''}
              rows={tableMode === 'spu' ? data.bySpu || [] : data.byKho || []}
              columns={
                tableMode === 'spu' ? (tuoiCho ? spuColsChuaXuat : spuCols) : khoCols
              }
              footer={
                tuoiCho && tableMode === 'spu'
                  ? (() => {
                      const rows = data.bySpu || [];
                      const don =
                        Number(data.kpi?.don_chot) ||
                        Number(data.chuaXuatTong?.don) ||
                        0;
                      const dt = rows.reduce((s, r) => s + (Number(r.dt_chot) || 0), 0);
                      return [
                        { content: `Tổng ${fmt.num(rows.length)} mã`, colSpan: 3 },
                        { content: fmt.num(don), className: 'num' },
                        { content: fmt.moneyFull(dt), className: 'num' },
                      ];
                    })()
                  : undefined
              }
            />
          </div>
        </div>
        {isPhatSinh ? <PheuBridgeOrders filters={filters} /> : null}
      </div>
    </div>
  );
}

export default memo(PheuDoanhThu);
