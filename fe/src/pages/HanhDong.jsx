import { memo, useEffect, useMemo } from 'react';
import { useApi } from '../lib/useApi';
import { fmt } from '../lib/format';
import BadgePk from '../components/BadgePk';
import DataTable from '../components/DataTable';
import PageLoading, { RefetchOverlay } from '../components/PageLoading';

const CANH_BAO_CLASS = {
  'Thiếu hàng': 'stock-thieu',
  'Sắp hết hàng': 'stock-sap-het',
  'Còn hàng': 'stock-con',
};

const CANH_BAO_RANK = {
  'Thiếu hàng': 0,
  'Sắp hết hàng': 1,
  'Còn hàng': 2,
};

function BadgeStock({ status }) {
  const s = status || '—';
  return <span className={`badge ${CANH_BAO_CLASS[s] || ''}`}>{s}</span>;
}

function countCanhBao(rows) {
  const out = { thieu: 0, sapHet: 0, con: 0 };
  for (const r of rows || []) {
    if (r.canh_bao === 'Thiếu hàng') out.thieu += 1;
    else if (r.canh_bao === 'Sắp hết hàng') out.sapHet += 1;
    else out.con += 1;
  }
  return out;
}

function packStats(pack) {
  const t = pack?.total || {};
  const rows = pack?.rows || [];
  const soMa = t.so_ma != null ? t.so_ma : rows.length;
  return {
    soMa,
    ton: t.ton_sl ?? 0,
    gt: t.ton_gt ?? 0,
    cb: countCanhBao(rows),
  };
}

function ActionCard({ targetId, tone, title, icon, stats, showAlert }) {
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
      {showAlert ? (
        <div className="hd-action-badges">
          <span className="badge stock-thieu">{fmt.num(stats.cb.thieu)} thiếu</span>
          <span className="badge stock-sap-het">{fmt.num(stats.cb.sapHet)} sắp hết</span>
          <span className="badge stock-con">{fmt.num(stats.cb.con)} còn</span>
        </div>
      ) : (
        <div className="hd-action-badges muted">Không cảnh báo tồn</div>
      )}
    </button>
  );
}

function ActionTable({ id, title, pack, showStockAlert = true, showKho = true, compact }) {
  const t = pack.total || {};
  const rows = pack.rows || [];
  const soMa = t.so_ma != null ? t.so_ma : rows.length;
  const cb = useMemo(() => countCanhBao(rows), [rows]);
  const columns = useMemo(() => {
    const cols = [
      { key: 'spu_key', label: 'SPU', search: true },
      { key: 'ten_san_pham', label: 'Tên sản phẩm' },
      { key: 'phan_khuc', label: 'Phân khúc', render: (r) => <BadgePk pk={r.phan_khuc} /> },
    ];
    if (showKho) cols.push({ key: 'kho', label: 'Kho' });
    cols.push(
      {
        key: 'ton_sl',
        label: 'Tồn hiện',
        className: 'num',
        sort: true,
        sortValue: (r) => r.ton_sl,
        render: (r) => fmt.num(r.ton_sl),
      },
      {
        key: 'ton_gt',
        label: 'GT tồn',
        className: 'num',
        sort: true,
        sortValue: (r) => r.ton_gt,
        render: (r) => fmt.moneyFull(r.ton_gt),
      },
      {
        key: 'dt',
        label: 'DT sau chốt',
        className: 'num',
        sort: true,
        sortValue: (r) => r.dt,
        render: (r) => fmt.moneyFull(r.dt),
      },
      {
        key: 'sl_ban',
        label: 'SL sau chốt',
        className: 'num',
        sort: true,
        sortValue: (r) => r.sl_ban,
        render: (r) => fmt.num(r.sl_ban),
      },
      {
        key: 'sl_30',
        label: 'SL 30n chốt',
        className: 'num',
        sort: true,
        sortValue: (r) => (r.sl_30 != null ? r.sl_30 : r.don_30),
        render: (r) => fmt.num(r.sl_30 != null ? r.sl_30 : r.don_30),
      },
    );
    if (showStockAlert) {
      cols.push({
        key: 'canh_bao',
        label: 'Cảnh báo tồn',
        sort: true,
        sortValue: (r) => CANH_BAO_RANK[r.canh_bao] ?? 9,
        render: (r) => {
          const sl30 = r.sl_30 != null ? r.sl_30 : r.don_30;
          const cover =
            r.cover_days != null && Number.isFinite(Number(r.cover_days))
              ? `~${fmt.num(r.cover_days, 0)} ngày`
              : '—';
          return (
            <div className="stock-alert-cell">
              <BadgeStock status={r.canh_bao} />
              <div className="muted stock-alert-sub">
                chốt {fmt.num(sl30)} · tồn {fmt.num(r.ton_sl)} · {cover}
              </div>
            </div>
          );
        },
      });
    }
    cols.push(
      {
        key: 'dang_ve',
        label: 'Hàng đang về',
        className: 'num col-dang-ve',
        sort: true,
        sortValue: (r) => r.dang_ve,
        render: (r) => fmt.num(r.dang_ve),
      },
      { key: 'goi_y', label: 'Gợi ý' }
    );
    return cols;
  }, [showStockAlert, showKho]);

  const footer = [
    { content: `Tổng ${fmt.num(soMa)} mã`, colSpan: showKho ? 4 : 3 },
    { content: fmt.num(t.ton_sl), className: 'num' },
    { content: fmt.moneyFull(t.ton_gt), className: 'num' },
    { content: fmt.moneyFull(t.dt), className: 'num' },
    { content: fmt.num(t.sl_ban), className: 'num' },
    { content: '' },
  ];
  if (showStockAlert) {
    footer.push({
      content: `${fmt.num(cb.thieu)} thiếu · ${fmt.num(cb.sapHet)} sắp hết`,
      className: 'muted',
    });
  }
  footer.push({ content: fmt.num(t.dang_ve), className: 'num' }, { content: '' });

  return (
    <div
      id={id}
      className={`card table-card hd-table-card${compact ? ' hd-table-compact' : ''}`}
    >
      <div className="table-card-head">
        <h2>{title}</h2>
      </div>
      <DataTable searchPlaceholder="Tìm SPU…" rows={rows} columns={columns} footer={footer} />
    </div>
  );
}

function HanhDong({ filters, onSnapChange, project }) {
  const { data, error, loading, refreshing } = useApi('/api/hanh-dong', filters);

  useEffect(() => {
    if (data?.snap && !filters.ngay_snapshot && onSnapChange) onSnapChange(data.snap);
  }, [data?.snap, filters.ngay_snapshot, onSnapChange]);

  if (error && !data) return <div className="error">{error}</div>;
  if (!data) {
    if (loading) return <PageLoading />;
    return <div className="loading">Không có dữ liệu.</div>;
  }

  const isVn = project === 'vietnam';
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
            <span className="hd-ky-chip-lab">Theo dõi realtime</span>
            <span>
              {data.snap || '—'} → {data.to || '—'}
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
        />
        <ActionCard
          targetId="hd-theo-doi"
          tone="slate"
          title="Theo dõi"
          icon="◎"
          stats={theoDoi}
          showAlert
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
      />

      <div className="grid-2 hd-bottom-grid">
        <ActionTable
          id="hd-theo-doi"
          title="Theo dõi (Bán chậm tại chốt)"
          pack={data.banCham || { rows: [] }}
          showKho={!isVn}
          compact
        />
        <ActionTable
          id="hd-xa-ton"
          title="Xả tồn / cắt đặt (Tồn xấu tại chốt)"
          pack={data.tonXau || { rows: [] }}
          showStockAlert={false}
          showKho={!isVn}
          compact
        />
      </div>
    </div>
  );
}

export default memo(HanhDong);
