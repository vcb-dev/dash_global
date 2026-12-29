import { memo } from 'react';
import { useApi } from '../lib/useApi';
import { fmt } from '../lib/format';
import BadgePk from '../components/BadgePk';
import DataTable from '../components/DataTable';
import PageLoading, { RefetchOverlay } from '../components/PageLoading';

/** Đã đặt hàng chưa (tính ở be/lib/hanhDongDat.js). */
const DAT_CLASS = {
  'Sắp hết': 'stock-thieu',
  'Chưa đặt': 'stock-thieu',
  'Đặt chưa đủ': 'stock-sap-het',
  'Vẫn đang đặt': 'stock-sap-het',
  'Có ở kho Global': 'dat-da-dat',
  'Đã đặt': 'dat-da-dat',
  'Đủ hàng': 'stock-con',
};
const DAT_RANK = {
  'Sắp hết': 0,
  'Chưa đặt': 0,
  'Đặt chưa đủ': 1,
  'Vẫn đang đặt': 1,
  'Có ở kho Global': 2,
  'Đã đặt': 3,
  'Theo đơn khách': 4,
  'Ngừng nhập': 5,
  'Đủ hàng': 6,
  'Không đặt': 7,
};
const TIP_DAT =
  'Chưa đặt: hết hoặc còn dưới 15 ngày bán mà chưa có PO. Đặt chưa đủ: có PO nhưng về hết vẫn chưa đủ 15 ngày bán. Đã đặt: PO đủ bù, chờ hàng về. Theo đơn khách: hàng chế tác. Ngừng nhập: tên mã ghi Dừng bán, Dừng nhập, Hủy hoặc Đổi mã.';
const TIP_DAT_GLOBAL = `${TIP_DAT} Có ở kho Global: hàng ở kho Global đủ bù, không cần đặt.`;
const TIP_KHO_SAPO =
  'Hàng ở kho Global bên Sapo (Global Vat + Kho Global No Vat), chưa sang Thái / Nhật. Dùng chung cho cả hai kho, không cộng vào Tồn.';
const TIP_VE = 'PO không ghi về kho nào nên số này là chung cho cả Thái và Nhật.';

function chuThichDat(r) {
  const [, thang, ngay] = (r.dat_han || '').split('-');
  const con =
    r.dat_het ? 'hết hàng' : r.dat_con != null ? `còn ~${fmt.num(r.dat_con, 0)} ngày` : '';
  if (r.dat === 'Đặt chưa đủ') return `cần thêm ${fmt.num(r.dat_thieu)}`;
  if (r.dat === 'Đã đặt' || r.dat === 'Vẫn đang đặt') {
    return ngay ? `${r.dat_qua_han ? 'quá hẹn' : 'hẹn giao'} ${ngay}/${thang}` : 'chưa có ngày giao';
  }
  if (r.dat === 'Không đặt') return '';
  if (r.dat === 'Có ở kho Global') return fmt.num(r.kho_sapo);
  return con;
}

/** Mã đang thiếu mà kho Global còn một ít, chưa đủ bù: ghi số lượng. */
function ghiChuKhoSapo(r) {
  if (['Đủ hàng', 'Không đặt', 'Có ở kho Global'].includes(r.dat)) return '';
  return r.kho_sapo > 0 ? `có ${fmt.num(r.kho_sapo)} ở kho Global` : '';
}

const tenKhoGon = (kho) =>
  /NHẬT/.test(kho || '') ? 'Nhật Bản' : /THÁI/.test(kho || '') ? 'Thái Lan' : kho === 'KHO MỸ' ? 'Mỹ' : kho || '—';

const COT = [
  { key: 'spu_key', label: 'SPU', search: true },
  { key: 'ten_san_pham', label: 'Tên sản phẩm' },
  { key: 'phan_khuc', label: 'Phân khúc', className: 'hd-nowrap', render: (r) => <BadgePk pk={r.phan_khuc} /> },
  { key: 'kho', label: 'Kho', className: 'hd-nowrap', render: (r) => tenKhoGon(r.kho) },
  { key: 'ton_sl', label: 'Tồn', className: 'num', sort: true, render: (r) => fmt.num(r.ton_sl) },
  {
    key: 'kho_sapo',
    label: 'Kho Global',
    tip: TIP_KHO_SAPO,
    className: 'num',
    sort: true,
    render: (r) => (
      <span title={`Có VAT ${fmt.num(r.kho_sapo_vat)} · Không VAT ${fmt.num(r.kho_sapo_kvat)}`}>{fmt.num(r.kho_sapo)}</span>
    ),
  },
  { key: 'don_ban', label: 'Đơn chốt', className: 'num', sort: true, render: (r) => fmt.num(r.don_ban) },
  { key: 'sl_30', label: 'SL bán 30 ngày', className: 'num', sort: true, render: (r) => fmt.num(r.sl_30) },
  { key: 'dt', label: 'Doanh thu', className: 'num', sort: true, render: (r) => fmt.moneyFull(r.dt) },
  {
    key: 'dang_ve',
    label: 'Hàng đang về',
    tip: TIP_VE,
    className: 'num',
    sort: true,
    render: (r) => fmt.num(r.dang_ve),
  },
  {
    key: 'dat',
    label: 'Cảnh báo',
    tip: TIP_DAT_GLOBAL,
    className: 'hd-nowrap',
    sort: true,
    sortValue: (r) => DAT_RANK[r.dat] ?? 9,
    render: (r) => (
      <div className="stock-alert-cell">
        <span className={`badge ${DAT_CLASS[r.dat] || ''}`}>{r.dat}</span>
        {chuThichDat(r) ? <div className="muted hd-dat-sub">{chuThichDat(r)}</div> : null}
        {ghiChuKhoSapo(r) ? <div className="hd-dat-sub">{ghiChuKhoSapo(r)}</div> : null}
      </div>
    ),
  },
];

const TIP_VN = { dang_ve: undefined, dat: TIP_DAT };
const COT_VN = COT.filter((c) => c.key !== 'kho' && c.key !== 'kho_sapo').map((c) =>
  c.key in TIP_VN ? { ...c, tip: TIP_VN[c.key] } : c
);

/** Đồ da: chưa có PO nên không xét đã đặt hay chưa, chỉ báo mã sắp hết. */
const TIP_DO_DA =
  'Sắp hết: hết hoặc còn dưới 15 ngày bán. Theo đơn khách: hàng thiết kế. Ngừng nhập: tên mã ghi Dừng bán, Dừng nhập, Hủy hoặc Đổi mã. Chưa có PO Đồ da nên chưa biết đã đặt hay chưa.';
const COT_DO_DA = COT_VN.filter((c) => c.key !== 'dang_ve').map((c) => (c.key === 'dat' ? { ...c, tip: TIP_DO_DA } : c));

function ActionTable({ id, title, pack, showKho, compact, laDoDa }) {
  const t = pack.total || {};
  const rows = pack.rows || [];
  const dem = pack.dem_dat || {};
  const footer = [
    { content: `Tổng ${fmt.num(t.so_ma ?? rows.length)} mã`, colSpan: showKho ? 4 : 3 },
    { content: fmt.num(t.ton_sl), className: 'num' },
    ...(showKho ? [{ content: fmt.num(t.kho_sapo), className: 'num' }] : []),
    { content: fmt.num(t.don_ban), className: 'num' },
    { content: '' },
    { content: fmt.moneyFull(t.dt), className: 'num' },
    ...(laDoDa ? [] : [{ content: fmt.num(t.dang_ve), className: 'num' }]),
    { content: dem['Chưa đặt'] ? `${fmt.num(dem['Chưa đặt'])} chưa đặt` : dem['Sắp hết'] ? `${fmt.num(dem['Sắp hết'])} sắp hết` : '' },
  ];
  return (
    <div id={id} className={`card table-card hd-table-card${compact ? ' hd-table-compact' : ''}`}>
      <div className="table-card-head">
        <h2>{title}</h2>
      </div>
      <DataTable searchPlaceholder="Tìm SPU…" rows={rows} columns={showKho ? COT : laDoDa ? COT_DO_DA : COT_VN} footer={footer} />
    </div>
  );
}

function packStats(pack) {
  const t = pack?.total || {};
  const rows = pack?.rows || [];
  const soMa = t.so_ma != null ? t.so_ma : rows.length;
  return {
    soMa,
    ton: t.ton_sl ?? 0,
    gt: t.ton_gt ?? 0,
    dat: pack?.dem_dat || {},
  };
}

function ActionCard({ targetId, tone, title, icon, stats, showAlert, laDoDa }) {
  return (
    <button
      type="button"
      className={`hd-action-card hd-tone-${tone}`}
      onClick={() => {
        const el = targetId ? document.getElementById(targetId) : null;
        if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }}
    >
      <div className="hd-action-top">
        <span className="hd-action-icon" aria-hidden>
          {icon}
        </span>
        <div className="hd-action-title">{title}</div>
      </div>
      <div className="hd-action-metrics">
        <div className="hd-metric">
          <span className="hd-metric-val">{fmt.num(stats.soMa)}</span>
          <span className="hd-metric-lab">mã</span>
        </div>
        <div className="hd-metric">
          <span className="hd-metric-val">{fmt.num(stats.ton)}</span>
          <span className="hd-metric-lab">Tồn</span>
        </div>
        <div className="hd-metric">
          <span className="hd-metric-val">{fmt.moneyFull(stats.gt)}</span>
          <span className="hd-metric-lab">GT</span>
        </div>
      </div>
      {showAlert && laDoDa ? (
        <div className="hd-action-badges">
          <span className="badge stock-thieu">{fmt.num(stats.dat['Sắp hết'] || 0)} sắp hết</span>
          <span className="badge stock-con">{fmt.num(stats.dat['Đủ hàng'] || 0)} đủ hàng</span>
        </div>
      ) : showAlert ? (
        <div className={`hd-action-badges${stats.dat['Có ở kho Global'] ? ' bon' : ''}`}>
          <span className="badge stock-thieu">{fmt.num(stats.dat['Chưa đặt'] || 0)} chưa đặt</span>
          <span className="badge stock-sap-het">{fmt.num(stats.dat['Đặt chưa đủ'] || 0)} đặt chưa đủ</span>
          {stats.dat['Có ở kho Global'] ? (
            <span className="badge dat-da-dat">{fmt.num(stats.dat['Có ở kho Global'])} kho Global</span>
          ) : null}
          <span className="badge dat-da-dat">{fmt.num(stats.dat['Đã đặt'] || 0)} đã đặt</span>
        </div>
      ) : (
        <div className="hd-action-badges muted">
          {stats.dat['Vẫn đang đặt'] ? `${fmt.num(stats.dat['Vẫn đang đặt'])} mã vẫn đang đặt thêm` : 'Không cảnh báo tồn'}
        </div>
      )}
    </button>
  );
}

function HanhDong({ filters, onSnapChange, project }) {
  const { data, error, loading, refreshing } = useApi('/api/hanh-dong', filters);

  if (error && !data) return <div className="error">{error}</div>;
  if (!data) {
    if (loading) return <PageLoading />;
    return <div className="loading">Không có dữ liệu.</div>;
  }

  const isVn = project !== 'global';
  const laDoDa = project === 'do_da';
  const ky = data.ky || {};
  const uuTien = packStats(data.banChay);
  const theoDoi = packStats(data.banCham);
  const xaTon = packStats(data.tonXau);

  return (
    <div className="page-stack hanh-dong-page page-refetch-host">
      <RefetchOverlay show={refreshing} />
      <div className="card hd-ky-bar">
        <label className="hd-ky-field">
          Kỳ chốt
          <select value={data.snap || ''} onChange={(e) => onSnapChange?.(e.target.value)}>
            {(data.snapshots || []).length ? (
              (data.snapshots || []).map((s) => (
                <option key={s.ngay_snapshot} value={s.ngay_snapshot}>
                  {s.ky_label || s.ngay_snapshot}
                </option>
              ))
            ) : (
              <option value="">—</option>
            )}
          </select>
        </label>
        <div className="hd-ky-meta">
          <span className="hd-ky-chip">
            <span className="hd-ky-chip-lab">Cửa sổ SL 30n</span>
            <span>
              {ky.tu_ngay_30 || '—'} → {ky.den_ngay_30 || '—'}
            </span>
          </span>
          <span className="hd-ky-chip hd-ky-live">
            <span className="hd-ky-dot" aria-hidden />
            <span className="hd-ky-chip-lab">Đơn/DT theo lọc</span>
            <span>
              {data.from || '—'} → {data.to || '—'}
            </span>
            <span className="muted">Tồn {data.asOf || '—'}</span>
          </span>
        </div>
      </div>

      <div className="hd-action-cards">
        <ActionCard
          targetId="hd-uu-tien"
          tone="navy"
          title="Ưu tiên về hàng / giữ stock"
          icon="✓"
          stats={uuTien}
          showAlert
          laDoDa={laDoDa}
        />
        <ActionCard
          targetId="hd-theo-doi"
          tone="slate"
          title="Theo dõi"
          icon="◎"
          stats={theoDoi}
          showAlert
          laDoDa={laDoDa}
        />
        <ActionCard
          targetId="hd-xa-ton"
          tone="amber"
          title="Xả tồn / cắt đặt"
          icon="↓"
          stats={xaTon}
          showAlert={false}
        />
      </div>

      <ActionTable
        id="hd-uu-tien"
        title="Ưu tiên về hàng / giữ stock (Bán chạy + Bán thường tại chốt)"
        pack={data.banChay || { rows: [] }}
        showKho={!isVn}
        laDoDa={laDoDa}
      />

      <div className="hd-bottom-grid">
        <ActionTable
          id="hd-theo-doi"
          title="Theo dõi (Bán chậm tại chốt)"
          pack={data.banCham || { rows: [] }}
          showKho={!isVn}
        laDoDa={laDoDa}
          compact
        />
        <ActionTable
          id="hd-xa-ton"
          title="Xả tồn / cắt đặt (Tồn xấu tại chốt)"
          pack={data.tonXau || { rows: [] }}
          showKho={!isVn}
        laDoDa={laDoDa}
          compact
        />
      </div>
    </div>
  );
}

export default memo(HanhDong);
