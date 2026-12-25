import { memo, useMemo, useState } from 'react';
import { useApi } from '../lib/useApi';
import { fmt } from '../lib/format';
import DataTable from './DataTable';
import PageLoading, { RefetchOverlay } from './PageLoading';

const LOAI = [
  ['cross', 'Cross-sell'],
  ['kem', 'Bán kèm'],
  ['up', 'Upsale'],
];
const TEN_LOAI = Object.fromEntries(LOAI);
const coLoai = (o, k) => (k === 'all' ? o.loai.length > 0 : o.loai.includes(k));

/** Đơn gắn tag cross-sell / bán kèm / upsale có kèm mã tồn xấu không — theo team (chỉ VN). */
function CrossSellTonXau({ filters }) {
  const { data, error, loading, refreshing } = useApi('/api/cross-sell', filters);
  const [loai, setLoai] = useState('all');
  const [team, setTeam] = useState('');

  const donLoai = useMemo(() => (data?.orders || []).filter((o) => coLoai(o, loai)), [data, loai]);
  // Số đơn có mã tồn xấu / tổng đơn của từng tag, ghi ngay trên nút.
  const demLoai = useMemo(() => {
    const out = {};
    for (const k of ['all', ...LOAI.map(([v]) => v)]) {
      const ds = (data?.orders || []).filter((o) => coLoai(o, k));
      out[k] = { don: ds.length, tx: ds.filter((o) => o.sl_tx > 0).length };
    }
    return out;
  }, [data]);
  const teams = useMemo(() => {
    const m = new Map();
    for (const o of donLoai) {
      const x = m.get(o.team) || { team: o.team, don: 0, don_tx: 0, sl_tx: 0, dt_tx: 0 };
      x.don += 1;
      if (o.sl_tx > 0) x.don_tx += 1;
      x.sl_tx += o.sl_tx;
      x.dt_tx += o.dt_tx;
      m.set(o.team, x);
    }
    return [...m.values()].sort((a, b) => b.don_tx - a.don_tx || b.don - a.don);
  }, [donLoai]);
  const teamOn = teams.some((t) => t.team === team) ? team : '';
  // Mỗi dòng = 1 mã trong 1 đơn (cùng mã khác size gộp lại); mã tồn xấu lên đầu.
  const dong = useMemo(() => {
    const out = [];
    for (const o of donLoai) {
      if (teamOn && o.team !== teamOn) continue;
      const m = new Map();
      for (const i of o.items) {
        const k = i.spu_key || i.ten;
        const x = m.get(k);
        if (x) x.sl += i.sl;
        else m.set(k, { _key: `${o.order_id}|${k}`, team: o.team, loai: o.loai.map((v) => TEN_LOAI[v]).join(', '), order_id: o.order_id, tien: o.tien, spu_key: i.spu_key, ten: i.ten, sl: i.sl, tx: i.tx });
      }
      out.push(...m.values());
    }
    return out.sort((a, b) => Number(b.tx) - Number(a.tx));
  }, [donLoai, teamOn]);

  if (error && !data) return <div className="error">{error}</div>;
  if (!data) return loading ? <PageLoading /> : <div className="loading">Không có dữ liệu.</div>;

  const tong = teams.reduce(
    (s, t) => ({ don: s.don + t.don, don_tx: s.don_tx + t.don_tx, sl_tx: s.sl_tx + t.sl_tx, dt_tx: s.dt_tx + t.dt_tx }),
    { don: 0, don_tx: 0, sl_tx: 0, dt_tx: 0 }
  );
  const ten = loai === 'all' ? 'gắn tag' : TEN_LOAI[loai];

  return (
    <div className="card table-card dtx-detail csx page-refetch-host">
      <RefetchOverlay show={refreshing} />
      <div className="table-card-head dtx-detail-head">
        <div className="dtx-detail-title">
          <h2>Đơn gắn tag</h2>
          <div className="seg">
            {[['all', 'Tất cả'], ...LOAI].map(([k, lab]) => (
              <button
                key={k}
                type="button"
                className={`seg-btn${loai === k ? ' on' : ''}`}
                onClick={() => {
                  setLoai(k);
                  setTeam('');
                }}
              >
                {lab} {fmt.num(demLoai[k].tx)}/{fmt.num(demLoai[k].don)}
              </button>
            ))}
          </div>
          <span className="csx-ket">
            <b>{fmt.num(tong.don_tx)}</b>/{fmt.num(tong.don)} đơn {ten} có mã tồn xấu
          </span>
        </div>
        <span className="muted dtx-table-count">
          Cả kỳ có {fmt.num(data.don_tx)} đơn bán được tồn xấu, {fmt.num(data.don_tx_khong_tag)} đơn không gắn tag nào
        </span>
      </div>
      <div className="csx-body">
        <DataTable
          wrapClassName="dtx-table csx-team"
          rows={teams}
          onRowClick={(r) => setTeam((c) => (c === r.team ? '' : r.team))}
          rowClassName={(r) => (r.team === teamOn ? 'is-selected' : '')}
          columns={[
            { key: 'team', label: 'Team' },
            { key: 'don', label: `Đơn ${ten}`, className: 'num', sort: true, render: (r) => fmt.num(r.don) },
            { key: 'don_tx', label: 'Có tồn xấu', className: 'num', sort: true, render: (r) => fmt.num(r.don_tx) },
            { key: 'sl_tx', label: 'SL tồn xấu', className: 'num', sort: true, render: (r) => fmt.num(r.sl_tx) },
            { key: 'dt_tx', label: 'DT tồn xấu', className: 'num', sort: true, render: (r) => fmt.money(r.dt_tx) },
          ]}
          footer={[
            { content: 'Tổng' },
            { className: 'num', content: fmt.num(tong.don) },
            { className: 'num', content: fmt.num(tong.don_tx) },
            { className: 'num', content: fmt.num(tong.sl_tx) },
            { className: 'num', content: fmt.money(tong.dt_tx) },
          ]}
        />
        <DataTable
          key={`${loai}|${teamOn}`}
          wrapClassName="dtx-table csx-don"
          rows={dong}
          searchPlaceholder="Mã / tên…"
          columns={[
            { key: 'team', label: 'Team' },
            {
              key: 'spu_key',
              label: 'Mã SP',
              search: true,
              searchValue: (r) => `${r.spu_key} ${r.ten} ${r.order_id}`,
              render: (r) => r.spu_key || '—',
            },
            {
              key: 'ten',
              label: 'Tên sản phẩm',
              className: 'csx-mon',
              render: (r) => (
                <span title={r.ten}>
                  {r.ten || '—'}
                  {r.sl > 1 ? ` (×${fmt.num(r.sl)})` : ''}
                </span>
              ),
            },
            ...(loai === 'all' ? [{ key: 'loai', label: 'Tag' }] : []),
            { key: 'order_id', label: 'Đơn' },
            { key: 'tien', label: 'Tiền đơn', className: 'num', sort: true, render: (r) => fmt.money(r.tien) },
            {
              key: 'tx',
              label: 'Tồn xấu',
              className: 'csx-tick',
              sort: true,
              sortValue: (r) => Number(r.tx),
              render: (r) => (r.tx ? <span aria-label="Có">✓</span> : ''),
            },
          ]}
        />
      </div>
    </div>
  );
}

export default memo(CrossSellTonXau);
