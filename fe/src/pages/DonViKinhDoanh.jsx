import { memo, useCallback, useMemo, useState } from 'react';
import { useApi } from '../lib/useApi';
import { fmt } from '../lib/format';
import { bar } from '../lib/charts';
import ChartCanvas from '../components/ChartCanvas';
import DataTable from '../components/DataTable';
import BadgePk from '../components/BadgePk';
import Kpi from '../components/Kpi';
import PageLoading, { RefetchOverlay } from '../components/PageLoading';

function pctText(p) {
  if (p == null) return 'chưa có kỳ trước';
  const s = `${p >= 0 ? '+' : ''}${fmt.pct(p)}`;
  return `${p >= 0 ? '↑' : '↓'} ${s} cùng kỳ tháng trước`;
}


const Ico = {
  team: (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <circle cx="9" cy="8" r="3" />
      <path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6" />
      <path d="M16 11a3 3 0 1 0 0-6M21 20c0-2.6-1.6-4.8-4-5.6" />
    </svg>
  ),
  money: (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v10M9.5 9.5c.8-1 4.5-1.5 4.5 1s-3 1.8-3 2.8 2.8 1.5 4 0" />
    </svg>
  ),
};

const NAVY = '#252e80';
const NAVY_SOFT = 'rgba(37,46,128,0.28)';
const NGOAI = 'Chưa gán';

function viNgay(ymd) {
  if (!ymd) return '—';
  const [, m, d] = String(ymd).slice(0, 10).split('-');
  return `${d}/${m}`;
}

const TX_METRIC = [
  ['sl', 'SL bán'],
  ['ma', 'Số mã'],
  ['dt', 'Doanh thu'],
];

const PK_CHINH = ['Bán chạy', 'Bán thường', 'Bán chậm', 'Tồn xấu', 'Hàng mới'];

const PK_LABEL = { Khác: 'Khác (TG, DV, chưa phân khúc)' };

function DonViKinhDoanh({ filters }) {
  const { data, error, loading, refreshing } = useApi('/api/dvkd', filters);
  // Chi tiết dưới biểu đồ: «dt» = SPU đã bán (bấm cột doanh thu), «tx» = SPU tồn xấu đã đẩy (bấm thanh tồn xấu).
  const [detail, setDetail] = useState('dt');
  const [dvFocus, setDvFocus] = useState('');
  const [pkFocus, setPkFocus] = useState('');
  const [txMetric, setTxMetric] = useState('sl');
  const tx = data?.ton_xau;
  // Bấm lại đúng team ở cùng biểu đồ → bỏ chọn; chuyển sang biểu đồ kia → giữ team đó.
  const pick = useCallback(
    (kind, dv) => {
      setDvFocus((c) => (kind === detail && c === dv ? '' : dv));
      setDetail(kind);
    },
    [detail]
  );
  const pickDt = useCallback((dv) => pick('dt', dv), [pick]);
  const pickTx = useCallback((dv) => pick('tx', dv), [pick]);
  const toggleDv = pickDt;
  const units = data?.units || [];
  const pk = data?.phan_khuc || [];

  const drawDt = useCallback(
    (canvas) => {
      const us = data?.units || [];
      if (!us.length) return;
      const on = detail === 'dt' && dvFocus;
      bar(canvas, us.map((u) => u.dv), us.map((u) => u.dt), {
        colors: us.map((u) => (!on || dvFocus === u.dv ? NAVY : NAVY_SOFT)),
        hideGrid: true,
        thick: false,
        onClick: (label) => pickDt(label),
      });
    },
    [data, detail, dvFocus, pickDt]
  );

  const drawTx = useCallback(
    (canvas) => {
      const us = tx?.units || [];
      if (!us.length) return;
      const v = (u) => (txMetric === 'dt' ? u.dt : txMetric === 'ma' ? u.so_ma : u.sl);
      const on = detail === 'tx' && dvFocus;
      bar(canvas, us.map((u) => u.dv), us.map(v), {
        colors: us.map((u) => (!on || dvFocus === u.dv ? '#c2410c' : 'rgba(194,65,12,0.28)')),
        format: txMetric === 'dt' ? undefined : 'num',
        integer: txMetric !== 'dt',
        hideGrid: true,
        thick: false,
        onClick: (label) => pickTx(label),
      });
    },
    [tx, txMetric, detail, dvFocus, pickTx]
  );

  const dtRows = useMemo(() => {
    let rows = data?.spu_ban || [];
    if (dvFocus && dvFocus !== NGOAI) rows = rows.filter((r) => r.dv === dvFocus);
    if (pkFocus) rows = rows.filter((r) => (pkFocus === 'Khác' ? !PK_CHINH.includes(r.phan_khuc) : r.phan_khuc === pkFocus));
    if (!dvFocus) {
      // Tất cả K1–K5: gộp theo SPU
      const m = new Map();
      for (const r of rows) {
        const x = m.get(r.spu_key) || { ...r, dv: '', don: 0, sl: 0, dt: 0, dvs: [] };
        x.don += r.don;
        x.sl += r.sl;
        x.dt += r.dt;
        x.dvs.push(r.dv);
        m.set(r.spu_key, x);
      }
      rows = [...m.values()].map((x) => ({ ...x, dv: x.dvs.join(', ') })).sort((a, b) => b.dt - a.dt);
    }
    return rows;
  }, [data, dvFocus, pkFocus]);

  const pkCount = useMemo(() => {
    let rows = data?.spu_ban || [];
    if (dvFocus && dvFocus !== NGOAI) rows = rows.filter((r) => r.dv === dvFocus);
    const c = {};
    for (const r of rows) {
      const k = PK_CHINH.includes(r.phan_khuc) ? r.phan_khuc : 'Khác';
      c[k] = (c[k] || 0) + r.sl;
    }
    return c;
  }, [data, dvFocus]);

  const txRows = useMemo(() => {
    const all = tx?.chi_tiet || [];
    if (!dvFocus) return all.filter((r) => r.dv !== NGOAI);
    return all.filter((r) => r.dv === dvFocus);
  }, [tx, dvFocus]);

  const tongK = useMemo(
    () =>
      units.reduce(
        (a, u) => ({ don: a.don + u.don, dt: a.dt + u.dt, dt_prev: a.dt_prev + u.dt_prev, sl: a.sl + u.sl, sl_ton: a.sl_ton + u.sl_ton }),
        { don: 0, dt: 0, dt_prev: 0, sl: 0, sl_ton: 0 }
      ),
    [units]
  );
  const pages = useMemo(
    () => (dvFocus && dvFocus !== NGOAI ? (data?.pages || []).filter((p) => p.dv === dvFocus) : data?.pages || []),
    [data, dvFocus]
  );

  const pushCols = useMemo(() => {
    const cols = [
      { key: 'dv', label: 'Đơn vị', render: (r) => <strong>{r.dv}</strong> },
      {
        key: 'sl',
        label: 'SL bán',
        className: 'num',
        sort: true,
        sortValue: (r) => r.sl,
        render: (r) => fmt.num(r.sl),
        tip: 'Hàng bán (bỏ hộp, khăn lau, nước rửa bạc, dịch vụ, mã trung gian).',
      },
    ];
    for (const k of pk) {
      cols.push({
        key: `pk_${k}`,
        label: PK_LABEL[k] || k,
        className: 'num',
        sort: true,
        sortValue: (r) => r.pk.find((x) => x.pk === k)?.dt || 0,
        tip:
          k === 'Khác'
            ? 'Doanh thu từ mã trung gian chưa đổi sang mã thật, dịch vụ, hộp, SPU chưa có phân khúc.'
            : `Doanh thu (phân bổ theo giá × SL dòng) và SL bán của SPU phân khúc «${k}».`,
        render: (r) => {
          const x = r.pk.find((y) => y.pk === k) || { sl: 0, dt: 0 };
          if (!x.dt && !x.sl) return <span className="muted">—</span>;
          return (
            <span title={`SL ${fmt.num(x.sl)} · ${fmt.pct(r.dt ? x.dt / r.dt : 0)} doanh thu đơn vị`}>
              {fmt.money(x.dt)}
              {x.sl ? <span className="muted"> · {fmt.num(x.sl)}</span> : null}
            </span>
          );
        },
      });
    }
    cols.push({
      key: 'ty_le_ton',
      label: '% SL từ hàng chậm / tồn xấu',
      className: 'num',
      sort: true,
      sortValue: (r) => r.ty_le_ton ?? -1,
      tip: 'SL bán thuộc phân khúc Bán chậm + Tồn xấu ÷ SL bán của đơn vị. Cao = đang đẩy được hàng tồn.',
      render: (r) => (r.ty_le_ton == null ? '—' : fmt.pct(r.ty_le_ton)),
    });
    return cols;
  }, [pk]);

  if (error && !data) return <div className="error">{error}</div>;
  if (!data) {
    if (loading) return <PageLoading />;
    return <div className="loading">Không có dữ liệu.</div>;
  }
  if (data.supported === false) {
    return <div className="loading">{data.message || 'Trang này chỉ có cho Việt Nam.'}</div>;
  }
  if (data.error) return <div className="error">{data.error}</div>;

  const chuaGanTong = (data.chua_gan || []).reduce((s, g) => s + g.dt, 0);

  return (
    <div className="page-stack dvkd-page page-refetch-host">
      <RefetchOverlay show={refreshing} />
      <div className="kpi-row kpi-row-6 dvkd-kpis">
        {units.map((u) => (
          <Kpi
            key={u.dv}
            label={u.dv}
            icon={Ico.team}
            value={fmt.money(u.dt)}
            tone={u.pct == null ? undefined : u.pct >= 0 ? 'good' : 'bad'}
            sub={`${fmt.num(u.don)} đơn · TB ${fmt.money(u.tb_don)} · ${pctText(u.pct)}`}
            hoverTitle={`Kỳ trước: ${fmt.money(u.dt_prev)} · ${fmt.num(u.don_prev)} đơn. Bấm để xem chi tiết ${u.dv}.`}
            onClick={() => toggleDv(u.dv)}
            className={dvFocus === u.dv ? 'is-active' : ''}
          />
        ))}
        <Kpi
          label="Tổng K1–K5"
          icon={Ico.money}
          value={fmt.money(tongK.dt)}
          sub={`${fmt.num(tongK.don)} đơn · ${fmt.pct(data.tong_dt ? tongK.dt / data.tong_dt : 0)} DT chốt toàn VN`}
          tip={`DT chốt toàn VN trong kỳ: ${fmt.money(data.tong_dt)} (${fmt.num(data.tong_don)} đơn).`}
        />
      </div>

      <div className="dvkd-main">
        <div className="dvkd-charts">
          <div className={`card dvkd-chart-card${detail === 'dt' ? ' is-on' : ''}`}>
            <div className="dvkd-card-head">
              <h2>Doanh thu theo đơn vị</h2>
              <span className="muted">Bấm cột → SPU đã bán</span>
            </div>
            <ChartCanvas draw={drawDt} className="dvkd-chart" />
          </div>
          <div className={`card dvkd-chart-card${detail === 'tx' ? ' is-on' : ''}`}>
            <div className="dvkd-card-head">
              <h2>Đẩy tồn xấu theo đơn vị</h2>
              <div className="seg seg-sm">
                {TX_METRIC.map(([k, l]) => (
                  <button
                    key={k}
                    type="button"
                    className={`seg-btn${txMetric === k ? ' on' : ''}`}
                    onClick={() => setTxMetric(k)}
                  >
                    {l}
                  </button>
                ))}
              </div>
            </div>
            {tx && !tx.error ? (
              <>
                <ChartCanvas draw={drawTx} className="dvkd-chart" />
                <div className="dvkd-tx-foot muted">
                  <span>
                    Chốt {viNgay(tx.snap)}: {fmt.num(tx.so_ma_cohort)} mã · đến {viNgay(tx.as_of)} đã đẩy{' '}
                    <strong>{fmt.num(tx.so_ma_da_day)} mã</strong>
                    {tx.khac && (tx.khac.sl || tx.khac.so_ma)
                      ? ` · ngoài K1–K5 ${fmt.num(tx.khac.sl)} SP`
                      : ''}
                  </span>
                  <a className="linkish" href="#day-ton-xau">
                    Hiệu quả đẩy tồn xấu →
                  </a>
                </div>
              </>
            ) : (
              <p className="muted">{tx?.error || 'Chưa có dữ liệu tồn xấu.'}</p>
            )}
          </div>
        </div>

        <div className="card table-card dvkd-detail">
          <div className="dvkd-card-head">
            <h2>
              {detail === 'dt' ? 'SPU đã bán' : 'SPU tồn xấu đã đẩy'}
              <span className="muted">
                {' '}· {dvFocus === NGOAI ? 'Ngoài K1–K5' : dvFocus || 'K1–K5'}
              </span>
            </h2>
            <div className="seg seg-sm">
              {['', ...units.map((u) => u.dv), ...(detail === 'tx' ? [NGOAI] : [])].map((k) => (
                <button
                  key={k || 'all'}
                  type="button"
                  className={`seg-btn${dvFocus === k ? ' on' : ''}`}
                  onClick={() => setDvFocus(k)}
                >
                  {k === '' ? 'Tất cả' : k === NGOAI ? 'Ngoài K' : k}
                </button>
              ))}
            </div>
          </div>
          {detail === 'dt' ? (
            <>
              <div className="dvkd-pk-chips">
                {['', ...PK_CHINH, 'Khác'].map((k) => (
                  <button
                    key={k || 'all'}
                    type="button"
                    className={`seg-btn${pkFocus === k ? ' on' : ''}`}
                    onClick={() => setPkFocus(k)}
                  >
                    {k || 'Mọi phân khúc'}
                    {k && pkCount[k] ? <span className="muted"> {fmt.num(pkCount[k])}</span> : null}
                  </button>
                ))}
              </div>
              <DataTable
                searchPlaceholder="Tìm SPU / tên…"
                rows={dtRows}
                columns={[
                  { key: 'spu_key', label: 'SPU', search: true, render: (r) => <strong>{r.spu_key}</strong> },
                  {
                    key: 'ten_san_pham',
                    label: 'Tên sản phẩm',
                    search: true,
                    render: (r) => (
                      <span className="dvkd-ten" title={`${r.ten_san_pham}${dvFocus ? '' : ` · ${r.dv}`}`}>
                        {r.ten_san_pham}
                      </span>
                    ),
                  },
                  ...(dvFocus ? [] : [{ key: 'dv', label: 'Team', render: (r) => <span className="dvkd-team">{r.dv}</span> }]),
                  { key: 'phan_khuc', label: 'Phân khúc', render: (r) => <BadgePk pk={r.phan_khuc} /> },
                  { key: 'sl', label: 'SL', className: 'num', sort: true, sortValue: (r) => r.sl, render: (r) => fmt.num(r.sl) },
                  { key: 'don', label: 'Đơn', className: 'num', sort: true, sortValue: (r) => r.don, render: (r) => fmt.num(r.don) },
                  { key: 'dt', label: 'Doanh thu', className: 'num', sort: true, sortValue: (r) => r.dt, render: (r) => fmt.money(r.dt) },
                ]}
                footer={[
                  { content: `Tổng ${fmt.num(dtRows.length)} mã`, colSpan: dvFocus ? 3 : 4 },
                  { content: fmt.num(dtRows.reduce((x, r) => x + r.sl, 0)), className: 'num' },
                  { content: '' },
                  { content: fmt.money(dtRows.reduce((x, r) => x + r.dt, 0)), className: 'num' },
                ]}
              />
            </>
          ) : (
            <DataTable
              searchPlaceholder="Tìm SPU / tên…"
              rows={txRows}
              columns={[
                ...(dvFocus ? [] : [{ key: 'dv', label: 'Team' }]),
                { key: 'spu_key', label: 'SPU', search: true, render: (r) => <strong>{r.spu_key}</strong> },
                {
                  key: 'ten_san_pham',
                  label: 'Tên sản phẩm',
                  search: true,
                  render: (r) => (
                    <span className="dvkd-ten" title={r.ten_san_pham}>
                      {r.ten_san_pham}
                    </span>
                  ),
                },
                { key: 'sl', label: 'SL', className: 'num', sort: true, sortValue: (r) => r.sl, render: (r) => fmt.num(r.sl) },
                { key: 'dt', label: 'Doanh thu', className: 'num', sort: true, sortValue: (r) => r.dt, render: (r) => fmt.money(r.dt) },
                {
                  key: 'ton_luc_chot',
                  label: `Tồn ${viNgay(tx?.snap)}`,
                  className: 'num',
                  sort: true,
                  sortValue: (r) => r.ton_luc_chot,
                  tip: 'Tồn (gộp mọi kho) tại ngày chốt tồn xấu.',
                  render: (r) => fmt.num(r.ton_luc_chot),
                },
                {
                  key: 'ton_hien_tai',
                  label: `Tồn ${viNgay(tx?.as_of)}`,
                  className: 'num',
                  sort: true,
                  sortValue: (r) => r.ton_hien_tai,
                  tip: 'Tồn (gộp mọi kho) cuối kỳ.',
                  render: (r) => fmt.num(r.ton_hien_tai),
                },
              ]}
              footer={[
                ...(dvFocus ? [] : [{ content: '' }]),
                { content: `Tổng ${fmt.num(new Set(txRows.map((r) => r.spu_key)).size)} mã`, colSpan: 2 },
                { content: fmt.num(txRows.reduce((x, r) => x + r.sl, 0)), className: 'num' },
                { content: fmt.money(txRows.reduce((x, r) => x + r.dt, 0)), className: 'num' },
                { content: '' },
                { content: '' },
              ]}
            />
          )}
        </div>
      </div>

      <div className="card table-card">
        <div className="table-card-head">
          <h2>Doanh thu theo phân khúc</h2>
          <span className="muted">Doanh thu · SL theo phân khúc SPU</span>
        </div>
        <DataTable
          rows={units}
          columns={pushCols}
          onRowClick={(r) => toggleDv(r.dv)}
          rowClassName={(r) => (dvFocus === r.dv ? 'row-on' : '')}
          footer={[
            { content: 'Tổng' },
            { content: fmt.num(tongK.sl), className: 'num' },
            ...pk.map((k) => ({
              content: fmt.money(units.reduce((s, u) => s + (u.pk.find((x) => x.pk === k)?.dt || 0), 0)),
              className: 'num',
            })),
            { content: tongK.sl ? fmt.pct(tongK.sl_ton / tongK.sl) : '—', className: 'num' },
          ]}
        />
      </div>

      <div className="card table-card">
        <div className="table-card-head">
          <h2>
            Doanh thu theo page
            {dvFocus && dvFocus !== NGOAI ? <span className="muted"> · {dvFocus}</span> : null}
          </h2>
          {dvFocus && dvFocus !== NGOAI ? (
            <button type="button" className="linkish" onClick={() => setDvFocus('')}>
              Bỏ lọc {dvFocus}
            </button>
          ) : null}
        </div>
        <DataTable
          searchPlaceholder="Tìm page / người phụ trách…"
          rows={pages}
          columns={[
            { key: 'dv', label: 'Đơn vị', sort: true, sortValue: (r) => r.dv },
            { key: 'page', label: 'Page / kênh', search: true },
            { key: 'nguoi', label: 'Người phụ trách', search: true },
            { key: 'nen_tang', label: 'Nền tảng' },
            { key: 'don', label: 'Đơn', className: 'num', sort: true, sortValue: (r) => r.don, render: (r) => fmt.num(r.don) },
            { key: 'dt', label: 'Doanh thu', className: 'num', sort: true, sortValue: (r) => r.dt, render: (r) => fmt.money(r.dt) },
          ]}
        />
      </div>

      <div className="card table-card">
        <div className="table-card-head">
          <h2>Chưa gán được đơn vị K1–K5</h2>
          <span className="muted">
            {fmt.money(chuaGanTong)} · {fmt.pct(data.tong_dt ? chuaGanTong / data.tong_dt : 0)} DT chốt
          </span>
        </div>
        <DataTable
          rows={data.chua_gan || []}
          columns={[
            { key: 'nhom', label: 'Nhóm' },
            { key: 'don', label: 'Đơn', className: 'num', sort: true, sortValue: (r) => r.don, render: (r) => fmt.num(r.don) },
            { key: 'dt', label: 'Doanh thu', className: 'num', sort: true, sortValue: (r) => r.dt, render: (r) => fmt.money(r.dt) },
          ]}
        />
        {data.page_chua_co?.length ? (
          <p className="page-note">
            Page có trên đơn nhưng chưa có trong sheet BC1 (thêm vào sheet là tự gán):{' '}
            {data.page_chua_co.map((p) => `${p.page} (${fmt.num(p.don)} đơn · ${fmt.money(p.dt)})`).join(' · ')}
          </p>
        ) : null}
      </div>
    </div>
  );
}

export default memo(DonViKinhDoanh);
