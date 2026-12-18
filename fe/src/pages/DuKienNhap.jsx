import { memo, useMemo, useState } from 'react';
import { useApi } from '../lib/useApi';
import { fmt } from '../lib/format';
import DataTable from '../components/DataTable';
import Kpi from '../components/Kpi';
import PageLoading, { RefetchOverlay } from '../components/PageLoading';

const PL_TONE = {
  'Bán chạy tồn ít': 'xau',
  'Bán chạy tồn tốt': 'chay',
  'Bán chạy tồn nhiều': 'chay',
  'Bán thường tồn ít': 'cham',
  'Bán thường tồn tốt': 'thuong',
  'Bán thường tồn nhiều': 'thuong',
};

function viDate(ymd) {
  if (!ymd) return '—';
  const [y, m, d] = String(ymd).slice(0, 10).split('-');
  return `${d}/${m}/${y}`;
}

function toCsv(rows) {
  const head = [
    'Thứ tự', 'Mã SKU', 'Tên sản phẩm', 'Mã gốc', 'Phân loại mã gốc', 'ISR mã gốc', 'Tồn kho SKU', 'Đang về',
    'Bán 30 ngày SKU', 'Dự báo nhu cầu SKU', 'Cần đặt (tính toán)', 'SL ĐẶT (sau MOQ)', 'ETA PO sớm nhất', 'Ghi chú', 'Cảnh báo mã gốc',
  ];
  const esc = (v) => {
    const s = v == null ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = rows.map((r) =>
    [
      r.stt, r.sku, r.ten, r.ma_goc, r.phan_loai, r.isr_goc != null ? r.isr_goc.toFixed(2) : '', r.ton, r.dang_ve,
      r.b30, r.du_bao.toFixed(1), r.can_dat, r.sl_dat, r.eta ? viDate(r.eta) : '', r.ghi_chu, r.canh_bao,
    ].map(esc).join(',')
  );
  return '\uFEFF' + [head.join(','), ...lines].join('\n');
}

function downloadCsv(rows, den) {
  const blob = new Blob([toCsv(rows)], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `du-kien-nhap-hang-${den || 'vn'}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function DuKienNhap({ filters }) {
  const { data, error, loading, refreshing } = useApi('/api/du-kien-nhap', filters);
  const [pl, setPl] = useState('');

  const rows = data?.rows || [];
  const shown = useMemo(() => (pl ? rows.filter((r) => r.phan_loai === pl) : rows), [rows, pl]);

  if (error && !data) return <div className="error">{error}</div>;
  if (!data) {
    if (loading) return <PageLoading />;
    return <div className="loading">Không có dữ liệu.</div>;
  }
  if (data.supported === false) {
    return <div className="loading">{data.message || 'Trang này chỉ có cho Việt Nam.'}</div>;
  }

  const s = data.summary || {};
  const ky = data.ky_ban || {};
  const shownTotal = shown.reduce((t, r) => t + r.sl_dat, 0);

  return (
    <div className="page-stack dkn-page page-refetch-host">
      <RefetchOverlay show={refreshing} />
      <p className="page-note dkn-note">
        Bán 30 ngày {viDate(ky.tu30)} → {viDate(ky.den)} (đã trừ hàng trả
        {data.nguon_hang_tra === 'sapo_api' ? ' theo Sapo' : ''}) · Tồn kho snapshot {viDate(data.ton_snapshot)} · 6 chi nhánh ·
        Đơn khách chưa có tồn: chưa có nguồn (tính 0).
      </p>

      <div className="kpi-row dkn-kpis">
        <Kpi label="Tổng SL đặt" value={fmt.num(s.tong_sl_dat)} tip="Tổng SL ĐẶT (sau MOQ) của các SKU cần đặt." />
        <Kpi label="Số SKU cần đặt" value={fmt.num(s.so_sku)} />
        <Kpi label="Số mã gốc" value={fmt.num(s.so_ma_goc)} />
        <Kpi label="Hàng đang về" value={fmt.num(s.dang_ve)} tip="PO Đã đặt hàng / Nhận một phần — cột còn thiếu." />
        <Kpi label="Tồn 6 chi nhánh" value={fmt.num(s.ton)} tip="Tồn âm tính bằng 0." />
        <Kpi
          label="Mã gốc bán đột biến"
          value={fmt.num(s.dot_bien)}
          tone={s.dot_bien ? 'warn' : undefined}
          tip="Tốc độ bán 7 ngày ≥ 2 lần tốc độ 30 ngày (bán 30 ngày ≥ 10), trong các mã cần đặt."
        />
      </div>

      <div className="dkn-chips">
        <button type="button" className={`chip${!pl ? ' is-active' : ''}`} onClick={() => setPl('')}>
          Tất cả · {fmt.num(s.so_sku)} SKU
        </button>
        {(data.theo_phan_loai || []).map((g) => (
          <button
            key={g.phan_loai}
            type="button"
            className={`chip${pl === g.phan_loai ? ' is-active' : ''}`}
            onClick={() => setPl(pl === g.phan_loai ? '' : g.phan_loai)}
          >
            {g.phan_loai} · {fmt.num(g.so_sku)} SKU · {fmt.num(g.sl_dat)}
          </button>
        ))}
      </div>

      <div className="card table-card">
        <div className="table-card-head">
          <h2>
            Kế hoạch nhập
            {pl ? <span className="muted"> · {pl}</span> : null}
          </h2>
          <span className="muted">
            {fmt.num(shown.length)} SKU · SL đặt {fmt.num(shownTotal)}{' '}
            <button type="button" className="chip" onClick={() => downloadCsv(shown, ky.den)}>
              Tải CSV
            </button>
          </span>
        </div>
        <DataTable
          searchPlaceholder="Tìm SKU / mã gốc / tên…"
          wrapClassName="dkn-table"
          rows={shown}
          columns={[
            { key: 'stt', label: 'TT', sort: true, className: 'num' },
            { key: 'sku', label: 'Mã SKU', sort: true, search: true },
            { key: 'ten', label: 'Tên sản phẩm', search: true, className: 'dkn-ten' },
            { key: 'ma_goc', label: 'Mã gốc', sort: true, search: true },
            {
              key: 'phan_loai',
              label: 'Phân loại mã gốc',
              sort: true,
              render: (r) => <span className={`badge ${PL_TONE[r.phan_loai] || ''}`}>{r.phan_loai}</span>,
            },
            { key: 'isr_goc', label: 'ISR mã gốc', sort: true, className: 'num', render: (r) => fmt.num(r.isr_goc, 2) },
            { key: 'ton', label: 'Tồn SKU', sort: true, className: 'num', render: (r) => fmt.num(r.ton) },
            { key: 'dang_ve', label: 'Đang về', sort: true, className: 'num', render: (r) => fmt.num(r.dang_ve) },
            { key: 'b30', label: 'Bán 30N', sort: true, className: 'num', render: (r) => fmt.num(r.b30) },
            { key: 'du_bao', label: 'Dự báo', sort: true, className: 'num', render: (r) => fmt.num(r.du_bao, 1) },
            { key: 'can_dat', label: 'Cần đặt', sort: true, className: 'num', render: (r) => fmt.num(r.can_dat) },
            {
              key: 'sl_dat',
              label: 'SL ĐẶT',
              sort: true,
              className: 'num',
              render: (r) => <strong>{fmt.num(r.sl_dat)}</strong>,
            },
            { key: 'eta', label: 'ETA PO', sort: true, render: (r) => (r.eta ? viDate(r.eta) : '—') },
            { key: 'ghi_chu', label: 'Ghi chú', render: (r) => r.ghi_chu || '' },
            {
              key: 'canh_bao',
              label: 'Cảnh báo',
              render: (r) => (r.canh_bao ? <span className="badge badge-warn">{r.canh_bao}</span> : ''),
            },
          ]}
        />
      </div>
    </div>
  );
}

export default memo(DuKienNhap);
