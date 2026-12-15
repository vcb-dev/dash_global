import { memo, useCallback } from 'react';
import { useChartFilter } from '../lib/chartFilter';
import { useApi } from '../lib/useApi';
import { fmt } from '../lib/format';
import { bar } from '../lib/charts';
import ChartCanvas from '../components/ChartCanvas';
import DataTable from '../components/DataTable';
import Kpi from '../components/Kpi';

const FLOWS = [
  ['ton_dau', 'Tồn đầu'],
  ['nhap_ncc', 'Nhập NCC'],
  ['chuyen_nhap', 'Chuyển đến'],
  ['khach_tra', 'Khách trả'],
  ['ban', 'Bán'],
  ['chuyen_xuat', 'Chuyển đi'],
  ['tra_ncc', 'Trả NCC'],
  ['ton_cuoi', 'Tồn cuối'],
];

const numCol = ([key, label]) => ({
  key,
  label,
  className: 'num',
  sort: true,
  sortValue: (r) => r[key],
  render: (r) => fmt.num(r[key]),
});

function XuatNhapTon({ filters }) {
  const applyChartFilter = useChartFilter();
  const { data, error, loading } = useApi('/api/xuat-nhap-ton', filters);

  const drawSpu = useCallback(
    (canvas) => {
      const top = (data?.rows || []).filter((r) => r.ban > 0).sort((a, b) => b.ban - a.ban).slice(0, 10);
      if (!top.length) return;
      bar(canvas, top.map((r) => r.spu_key), top.map((r) => r.ban), {
        horizontal: true,
        color: '#0f766e',
        format: 'num',
        hideXGrid: true,
        padRight: 28,
        onClick: (label) => applyChartFilter({ spu: label }),
      });
    },
    [data, applyChartFilter]
  );

  if (error && !data) return <div className="error">{error}</div>;
  if (!data) {
    if (loading) return <div className="loading">Đang tải…</div>;
    return <div className="loading">Không có dữ liệu.</div>;
  }
  if (!data.supported) return <div className="card">Báo cáo này chỉ có cho dự án Việt Nam.</div>;

  const k = data.kpi;
  const nhap = k.nhap_ncc + k.chuyen_nhap + k.khach_tra;
  const xuat = k.ban + k.chuyen_xuat + k.tra_ncc;

  return (
    <div className={`page-stack${loading ? ' is-loading' : ''}`}>
      <div className="muted">
        Kỳ {data.from} → {data.to} · neo theo tồn Sapo ngày {data.snapshot}. Tồn quá khứ tính lùi từ đơn bán, phiếu
        nhập, chuyển kho, hàng trả; không gồm phiếu kiểm kê (Sapo không cấp API).
        {k.ton_am < 0 ? ` Phần tồn âm do thiếu phiếu: ${fmt.num(k.ton_am)}.` : ''}
      </div>
      <div className="hdv-topline">
        <Kpi label="Tồn đầu kỳ" value={fmt.num(k.ton_dau)} />
        <Kpi label="Nhập trong kỳ" value={fmt.num(nhap)} tip="Nhập NCC + chuyển đến + khách trả." />
        <Kpi label="Xuất trong kỳ" value={fmt.num(xuat)} tip="Bán (đã giao) + chuyển đi + trả NCC." />
        <Kpi label="Bán" value={fmt.num(k.ban)} />
        <Kpi label="Tồn cuối kỳ" tone="ok" value={fmt.num(k.ton_cuoi)} />
        <Kpi label="GT tồn cuối" value={fmt.num(k.gt_cuoi)} tip="Theo giá vốn hiện tại." />
      </div>

      <div className="card">
        <h2>Top SPU bán trong kỳ</h2>
        <ChartCanvas draw={drawSpu} className="hdv-chart" />
      </div>

      <div className="card table-card">
        <div className="table-card-head">
          <h2>Theo kho</h2>
        </div>
        <DataTable rows={data.byKho} columns={[{ key: 'kho', label: 'Kho' }, ...FLOWS.map(numCol)]} />
      </div>

      <div className="card table-card">
        <div className="table-card-head">
          <h2>Theo SPU × kho</h2>
          <span className="muted hdv-table-count">
            {fmt.num(data.rows.length)} / {fmt.num(data.total)} dòng
          </span>
        </div>
        <DataTable
          searchPlaceholder="Tìm SPU / tên…"
          rows={data.rows}
          columns={[
            {
              key: 'spu_key',
              label: 'SPU',
              search: true,
              searchValue: (r) => `${r.spu_key || ''} ${r.ten_san_pham || ''}`,
            },
            { key: 'ten_san_pham', label: 'Tên sản phẩm' },
            { key: 'kho', label: 'Kho' },
            ...FLOWS.map(numCol),
          ]}
        />
      </div>
    </div>
  );
}

export default memo(XuatNhapTon);
