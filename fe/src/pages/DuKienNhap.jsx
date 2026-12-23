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
    'Thứ tự', 'Mã SKU', 'Tên sản phẩm', 'Mã gốc', 'Phân loại mã gốc', 'ISR mã gốc', 'Tồn kho SKU', 'Có thể bán', 'Khách chờ', 'Đang về', 'PO nháp',
    'Bán 30 ngày SKU', 'Dự báo nhu cầu SKU', 'Cần đặt (tính toán)', 'SL ĐẶT (sau MOQ)', 'ETA PO sớm nhất', 'Ghi chú', 'Cảnh báo mã gốc',
  ];
  const esc = (v) => {
    const s = v == null ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = rows.map((r) =>
    [
      r.stt, r.sku, r.ten, r.ma_goc, r.phan_loai, r.isr_goc != null ? r.isr_goc.toFixed(2) : '', r.ton, r.co_the_ban ?? '', r.don_khach, r.dang_ve, r.po_nhap,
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


const n0 = (v) => fmt.num(v);
const n1 = (v) => fmt.num(v, 1);
const n2 = (v) => fmt.num(v, 2);

/** Ô có giải thích cách tính khi rê chuột (title nhiều dòng). */
function Why({ text, children, strong }) {
  const body = strong ? <strong>{children}</strong> : children;
  return (
    <span className="dkn-why" title={text}>
      {body}
    </span>
  );
}

function buildColumns(T, snap = {}) {
  const cungNgay = !snap.cb || snap.cb === snap.ton;
  const w7 = Math.round((T.w7 ?? 0.2) * 100);
  const w15 = Math.round((T.w15 ?? 0.4) * 100);
  const w30 = Math.round((T.w30 ?? 0.4) * 100);
  const sx = T.thoi_gian_sx ?? 30;
  const mv = T.mua_vu ?? 1;
  const moqSize = T.moq_size ?? 15;
  const moqKhac = T.moq_khac ?? 30;
  const isrText = (r) => {
    const base = `ISR = Tồn mã gốc ÷ Bán 30 ngày mã gốc\n= ${n0(r.goc_ton)} ÷ ${n0(r.goc_b30)} = ${n2(r.isr_goc)}`;
    const nguong =
      r.nhom === 'Bán chạy'
        ? `Bán chạy: < ${T.bc_ton_it_duoi} tồn ít · ≥ ${T.bc_ton_nhieu_tu} tồn nhiều · còn lại tồn tốt`
        : `Bán thường: < ${T.bt_ton_it_duoi} tồn ít · > ${T.bt_ton_nhieu_tren} tồn nhiều · còn lại tồn tốt`;
    return `${base}\n${nguong}`;
  };
  const duBaoText = (r) =>
    [
      `Tốc độ mã gốc = ${w7}%×${n0(r.goc_b7)}/7 + ${w15}%×${n0(r.goc_b15)}/15 + ${w30}%×${n0(r.goc_b30)}/30`,
      `= ${n2(r.goc_toc_do)} SP/ngày`,
      `Dự báo mã gốc = ${n2(r.goc_toc_do)} × ${sx} ngày SX${mv !== 1 ? ` × mùa vụ ${mv}` : ''} = ${n1(r.goc_du_bao)}`,
      `Tỷ trọng SKU = bán 30N SKU ÷ mã gốc = ${n0(r.b30)} ÷ ${n0(r.goc_b30)} = ${fmt.pct(r.ty_trong)}`,
      `Dự báo SKU = ${fmt.pct(r.ty_trong)} × ${n1(r.goc_du_bao)} = ${n1(r.du_bao)}`,
    ].join('\n');
  const canDatText = (r) =>
    [
      `Tồn mục tiêu khi hàng về = ISR mục tiêu ${n1(r.isr_mt)} × dự báo ${n1(r.du_bao)} = ${n1(r.ton_mt)}`,
      `Bán trong ${sx} ngày chờ hàng = ${n1(r.ban_cho)}`,
      `Cần đặt = làm tròn lên(${n1(r.ban_cho)} + ${n1(r.ton_mt)} + khách chờ ${n0(r.don_khach)} − tồn ${n0(r.ton)} − đang về ${n0(r.dang_ve)} − PO nháp ${n0(r.po_nhap)})`,
      `= ${n0(r.can_dat)}`,
    ].join('\n');
  const slDatText = (r) => {
    if (r.moq_loai === 'size') {
      return `Dòng có size (nhẫn N, kiềng K, lắc L): tối thiểu ${moqSize}/SKU\nSL đặt = max(${n0(r.can_dat)}, ${moqSize}) = ${n0(r.sl_dat)}`;
    }
    const tong = r.goc_can_dat_sku;
    const lines = [
      `Dòng không size: tối thiểu ${moqKhac}/mã gốc mỗi lần đặt`,
      `Tổng cần đặt các SKU của ${r.ma_goc} = ${n0(tong)}`,
    ];
    if (r.sl_dat > r.can_dat) {
      lines.push(`Thiếu ${n0(moqKhac - tong)} → dồn vào SKU cần nhiều nhất: ${n0(r.can_dat)} + ${n0(r.sl_dat - r.can_dat)} = ${n0(r.sl_dat)}`);
    } else {
      lines.push(`Đủ MOQ → SL đặt = cần đặt = ${n0(r.sl_dat)}`);
    }
    return lines.join('\n');
  };

  return [
    { key: 'stt', label: 'TT', sort: true, className: 'num', tip: 'Thứ tự ưu tiên: bán chạy tồn ít lên đầu, cùng nhóm thì SL đặt lớn trước.' },
    { key: 'sku', label: 'Mã SKU', sort: true, search: true },
    { key: 'ten', label: 'Tên sản phẩm', search: true, className: 'dkn-ten' },
    {
      key: 'ma_goc',
      label: 'Mã gốc',
      sort: true,
      search: true,
      tip: 'SKU dạng B0049-50-S-WH → mã gốc B0049. Mã chế tác, phụ kiện: mỗi SKU là một mã gốc.',
    },
    {
      key: 'phan_loai',
      label: 'Phân loại mã gốc',
      sort: true,
      tip: `Nhóm bán theo bán 30 ngày mã gốc: ≥ ${T.ban_chay_tu} bán chạy · ${T.ban_thuong_tu}–${T.ban_chay_tu - 1} bán thường · ${T.ban_cham_tu}–${T.ban_thuong_tu - 1} bán chậm (không đặt).\nTồn ít / tốt / nhiều theo ISR.`,
      render: (r) => (
        <span className={`badge ${PL_TONE[r.phan_loai] || ''}`} title={`Bán 30 ngày mã gốc ${n0(r.goc_b30)} → ${r.nhom}\n${isrText(r)}`}>
          {r.phan_loai}
        </span>
      ),
    },
    {
      key: 'isr_goc',
      label: 'ISR mã gốc',
      sort: true,
      className: 'num',
      tip: 'ISR = Tồn kho mã gốc ÷ Bán 30 ngày mã gốc (số tháng bán được với tồn hiện có).',
      render: (r) => <Why text={isrText(r)}>{n2(r.isr_goc)}</Why>,
    },
    {
      key: 'ton',
      label: 'Tồn SKU',
      sort: true,
      className: 'num',
      tip: 'Tồn kho Sapo cộng 6 chi nhánh (Tham_so); tồn âm tính bằng 0.',
      render: (r) => n0(r.ton),
    },
    {
      key: 'co_the_ban',
      label: 'Có thể bán',
      tip: 'Sapo «Có thể bán» = tồn − hàng đang giữ cho đơn, cộng 6 chi nhánh. Số âm là khách đã đặt mà chưa có hàng, được cộng vào Cần đặt (cột Khách chờ).',
      sort: true,
      className: 'num',
      render: (r) => (
        <Why
          text={
            cungNgay
              ? `Có thể bán ${n0(r.co_the_ban)} = tồn ${n0(r.ton)} − đang giữ cho đơn ${n0((r.ton ?? 0) - (r.co_the_ban ?? 0))}`
              : `Có thể bán ${n0(r.co_the_ban)} — số Sapo hiện tại (${viDate(snap.cb)}), không lùi theo ngày lọc`
          }
        >
          <span style={r.co_the_ban < 0 ? { color: 'var(--danger)' } : undefined}>{n0(r.co_the_ban)}</span>
        </Why>
      ),
    },
    {
      key: 'don_khach',
      label: 'Khách chờ',
      sort: true,
      className: 'num',
      tip: 'Khách đã đặt mà chưa có hàng = phần «Có thể bán» bị âm trên Sapo.',
      render: (r) => n0(r.don_khach),
    },
    {
      key: 'dang_ve',
      label: 'Đang về',
      sort: true,
      className: 'num',
      tip: 'PO trạng thái Đã đặt hàng / Nhận một phần — cột Số lượng còn thiếu.',
      render: (r) => n0(r.dang_ve),
    },
    {
      key: 'po_nhap',
      label: 'PO nháp',
      sort: true,
      className: 'num',
      tip: 'PO còn ở trạng thái Nháp — trừ vào Cần đặt để không đặt trùng.',
      render: (r) => n0(r.po_nhap),
    },
    {
      key: 'b30',
      label: 'Bán 30N',
      sort: true,
      className: 'num',
      tip: 'Số lượng thực 30 ngày = bán − hàng trả lại (âm tính bằng 0), bỏ đơn hủy.',
      render: (r) => <Why text={`Bán 7N ${n0(r.b7)} · 15N ${n0(r.b15)} · 30N ${n0(r.b30)} (đã trừ hàng trả)`}>{n0(r.b30)}</Why>,
    },
    {
      key: 'du_bao',
      label: 'Dự báo',
      sort: true,
      className: 'num',
      tip: `Dự báo nhu cầu SKU trong ${sx} ngày sản xuất = tỷ trọng bán 30N của SKU × dự báo mã gốc.\nTốc độ = ${w7}% tốc độ 7N + ${w15}% tốc độ 15N + ${w30}% tốc độ 30N.`,
      render: (r) => <Why text={duBaoText(r)}>{n1(r.du_bao)}</Why>,
    },
    {
      key: 'can_dat',
      label: 'Cần đặt',
      sort: true,
      className: 'num',
      tip: `Cần đặt = làm tròn lên(bán trong ${sx} ngày chờ hàng + tồn mục tiêu + khách chờ − tồn − đang về − PO nháp).\nMã gốc tồn nhiều thì không đặt.\nTồn mục tiêu = ISR mục tiêu (bán chạy ${T.isr_mt_ban_chay}, bán thường ${T.isr_mt_ban_thuong}) × dự báo.`,
      render: (r) => <Why text={canDatText(r)}>{n0(r.can_dat)}</Why>,
    },
    {
      key: 'sl_dat',
      label: 'SL ĐẶT',
      sort: true,
      className: 'num',
      tip: `SL đặt sau MOQ: nhẫn/kiềng/lắc tối thiểu ${moqSize}/SKU; dòng khác tối thiểu ${moqKhac}/mã gốc.`,
      render: (r) => (
        <Why text={slDatText(r)} strong>
          {n0(r.sl_dat)}
        </Why>
      ),
    },
    { key: 'eta', label: 'ETA PO', sort: true, tip: 'Hạn giao sớm nhất của PO còn thiếu hàng.', render: (r) => (r.eta ? viDate(r.eta) : '—') },
    { key: 'ghi_chu', label: 'Ghi chú', render: (r) => r.ghi_chu || '' },
    {
      key: 'canh_bao',
      label: 'Cảnh báo',
      tip: `Bán đột biến: tốc độ 7N ≥ ${T.dot_bien_x} lần tốc độ 30N (mã gốc bán 30N ≥ ${T.dot_bien_tu_b30}).`,
      render: (r) =>
        r.canh_bao ? (
          <span
            className="badge badge-warn"
            title={`Tốc độ 7N ${n2(r.goc_b7 / 7)}/ngày vs 30N ${n2(r.goc_b30 / 30)}/ngày (×${n1(r.goc_b30 ? (r.goc_b7 / 7) / (r.goc_b30 / 30) : 0)})`}
          >
            {r.canh_bao}
          </span>
        ) : (
          ''
        ),
    },
  ];
}

function DuKienNhap({ filters }) {
  const { data, error, loading, refreshing } = useApi('/api/du-kien-nhap', filters);
  const [pl, setPl] = useState('');

  const rows = data?.rows || [];
  const shown = useMemo(() => (pl ? rows.filter((r) => r.phan_loai === pl) : rows), [rows, pl]);
  const columns = useMemo(
    () => buildColumns(data?.tham_so || {}, { ton: data?.ton_snapshot, cb: data?.co_the_ban_snapshot }),
    [data?.tham_so, data?.ton_snapshot, data?.co_the_ban_snapshot]
  );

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
        {data.nguon_hang_tra === 'sapo_api' ? ' theo Sapo' : ''}) · Tồn kho ngày {viDate(data.ton_snapshot)} · 6 chi nhánh ·
        Khách chờ hàng lấy từ «Có thể bán» âm trên Sapo · Mã tồn nhiều không đặt.
        {data.ngay_moc_theo_loc
          ? ` Tính theo ngày cuối bộ lọc; «Có thể bán» và hàng đang về là số hiện tại${data.co_the_ban_snapshot ? ` (${viDate(data.co_the_ban_snapshot)})` : ''}.`
          : ''}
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
          columns={columns}
        />
      </div>
    </div>
  );
}

export default memo(DuKienNhap);
