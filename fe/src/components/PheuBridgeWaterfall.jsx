import { memo, useEffect, useState } from 'react';
import { api, peekApi } from '../lib/api';
import { fmt } from '../lib/format';
import { useChartFilter } from '../lib/chartFilter';
import DataTable from './DataTable';
import PageLoading from './PageLoading';

const ROWS = [
  { key: 'xuat_trong_ky', tone: 'base' },
  { key: 'xuat_truoc_tc_trong_ky', tone: 'plus' },
  { key: 'xuat_trong_ky_chua_tc', tone: 'minus' },
  { key: 'khach_tra', tone: 'minus', chiXem: true },
  { key: 'tc_trong_ky', tone: 'result' },
];

const BUCKET_LABEL = {
  xuat_trong_ky: 'DT xuất trong kỳ',
  xuat_truoc_tc_trong_ky: 'Xuất trước kỳ, TC trong kỳ',
  xuat_trong_ky_chua_tc: 'Xuất trong kỳ, chưa TC',
  tc_trong_ky: 'DT thành công trong kỳ',
};

function PheuBridgeWaterfall({ bridge, filters }) {
  const applyChartFilter = useChartFilter();
  const bucket = filters.cau_noi && filters.cau_noi !== 'All' ? filters.cau_noi : null;

  if (!bridge) return null;

  const items = ROWS.map((r) => ({ ...r, ...(bridge[r.key] || {}) })).filter((r) => r.bucket);
  const maxDt = Math.max(1, ...items.map((r) => Math.abs(Number(r.dt) || 0)));

  return (
    <div className="card pheo-bridge">
      <h2>Cầu nối Xuất → Thành công</h2>
      <p className="muted pheo-bridge-hint">Bấm hàng để lọc KPI + xem danh sách SPU bên dưới</p>
      <div className="pheo-bridge-rows">
        {items.map((r) => {
          const w = Math.max(4, (Math.abs(Number(r.dt) || 0) / maxDt) * 100);
          const sign =
            r.tone === 'plus' ? '+' : r.tone === 'minus' ? '−' : r.tone === 'result' ? '=' : '';
          const on = bucket === r.bucket;
          return (
            <button
              key={r.bucket}
              type="button"
              className={`pheo-bridge-row tone-${r.tone}${on ? ' on' : ''}`}
              disabled={r.chiXem}
              onClick={() => applyChartFilter({ cau_noi: r.bucket })}
            >
              <span className="pheo-bridge-label">
                {sign ? <span className="pheo-bridge-sign">{sign}</span> : null}
                {r.label}
                <span className="muted"> ({fmt.num(r.don)} đơn)</span>
              </span>
              <span className="pheo-bridge-bar-wrap">
                <span className="pheo-bridge-bar" style={{ width: `${w}%` }} />
              </span>
              <span className="pheo-bridge-dt num">
                {r.tone === 'plus' ? '+' : r.tone === 'minus' ? '−' : ''}
                {fmt.money(Math.abs(Number(r.dt) || 0))}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Danh sách SPU full-width dưới hàng Cầu nối | Theo kho (giống Overview pk-detail). */
export function PheuBridgeOrders({ filters }) {
  const bucket = filters.cau_noi && filters.cau_noi !== 'All' ? filters.cau_noi : null;
  const [orders, setOrders] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!bucket) {
      setOrders(null);
      setLoading(false);
      setError('');
      return;
    }
    let cancelled = false;
    const q = { ...filters, bucket };
    const cached = peekApi('/api/pheu-orders', q);
    setOrders(cached);
    setLoading(!cached);
    setError('');
    api('/api/pheu-orders', q)
      .then((res) => {
        if (cancelled) return;
        setOrders(res);
        setLoading(false);
      })
      .catch((e) => {
        if (cancelled) return;
        setError(String(e.message || e));
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [bucket, filters]);

  if (!bucket) return null;

  const label = BUCKET_LABEL[bucket] || bucket;
  const n = orders?.rows?.length;

  return (
    <div className="card pheo-bridge-orders-full">
      <div className="table-card-head">
        <h2>
          Danh sách SPU · {label} ({loading && !orders ? '…' : fmt.num(n ?? 0)})
        </h2>
      </div>
      {error ? <div className="error">{error}</div> : null}
      {loading && !orders ? <PageLoading inline>Đang tải đơn…</PageLoading> : null}
      {orders ? (
        <DataTable
          searchPlaceholder="Tìm SPU…"
          wrapClassName="tall"
          rows={orders.rows || []}
          columns={[
            {
              key: 'spu_key',
              label: 'SPU',
              search: true,
              sort: true,
              sortValue: (r) => r.spu_key || '',
            },
            { key: 'ten_san_pham', label: 'Tên SP' },
            {
              key: 'ngay_xuat',
              label: 'Ngày xuất',
              sort: true,
              sortValue: (r) => r.ngay_xuat || '',
              render: (r) => r.ngay_xuat || '—',
            },
            {
              key: 'ngay_thanh_cong',
              label: 'Ngày TC',
              sort: true,
              sortValue: (r) => r.ngay_thanh_cong || '',
              render: (r) => r.ngay_thanh_cong || '—',
            },
            { key: 'kho', label: 'Kho' },
            {
              key: 'dt',
              label: 'DT',
              className: 'num',
              sort: true,
              sortValue: (r) => r.dt,
              render: (r) => fmt.moneyFull(r.dt),
            },
          ]}
        />
      ) : null}
    </div>
  );
}

export default memo(PheuBridgeWaterfall);
