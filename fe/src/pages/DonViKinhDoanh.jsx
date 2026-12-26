import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useApi } from '../lib/useApi';
import { fmt } from '../lib/format';
import { bar } from '../lib/charts';
import ChartCanvas from '../components/ChartCanvas';
import DataTable from '../components/DataTable';
import Kpi from '../components/Kpi';
import PageLoading, { RefetchOverlay } from '../components/PageLoading';

function pctText(p) {
  if (p == null) return '';
  return ` · ${p >= 0 ? '↑' : '↓'} ${fmt.pct(Math.abs(p))}`;
}

const tongTraffic = (rows, k) => {
  const co = rows.filter((r) => r[k] != null);
  return co.length ? fmt.num(co.reduce((x, r) => x + r[k], 0)) : '—';
};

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

const ngayVn = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '—');
const TIP = {
  ton: (d) => `Tồn cuối ngày ${ngayVn(d.ton_ngay)}, ${d.ton_dv ? 'theo kho của team đang chọn' : 'gộp mọi kho, không chia theo team'}.`,
  co_the_ban: (d) =>
    d.co_the_ban_ngay
      ? `Tồn trừ hàng đang giữ cho đơn, theo ${d.ton_dv ? 'POS' : 'Sapo'} sáng ${ngayVn(d.co_the_ban_ngay)}.`
      : `Không có số ${d.ton_dv ? 'POS' : 'Sapo'} lưu cho ngày này.`,
  view: (d) => `Lượt xem đến nay của video đăng trong khoảng ngày lọc, chỉ kênh của các đơn vị.`,
};

function AnhSpu({ src, ten, onXem }) {
  const [hong, setHong] = useState(false);
  if (!src || hong) return <span className="dvkd-anh" aria-hidden />;
  return (
    <button type="button" className="dvkd-anh-nut" title="Bấm để xem ảnh lớn" aria-label={`Xem ảnh ${ten}`} onClick={onXem}>
      <img className="dvkd-anh" src={src} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setHong(true)} />
    </button>
  );
}

/** Ảnh lớn: bấm ra ngoài, nút × hoặc phím Esc để đóng. */
function XemAnh({ sp, onDong }) {
  const ref = useRef(null);
  useEffect(() => {
    if (sp && !ref.current.open) ref.current.showModal();
  }, [sp]);
  if (!sp) return null;
  return (
    <dialog ref={ref} className="dvkd-xem" onCancel={onDong} onClick={(e) => e.target === ref.current && onDong()}>
      <div className="dvkd-xem-trong">
        <button type="button" className="dvkd-xem-dong" aria-label="Đóng" onClick={onDong}>
          ×
        </button>
        <img src={sp.anh.replace('/thumb/compact/', '/')} alt={sp.ten_san_pham} referrerPolicy="no-referrer" />
        <p>
          <strong>{sp.spu_key}</strong> {sp.ten_san_pham}
        </p>
      </div>
    </dialog>
  );
}

/** Video của một mã theo từng team; bấm vào team để xem từng kênh. */
function XemTeam({ sp, tenDv, onDong }) {
  const ref = useRef(null);
  useEffect(() => {
    if (sp && !ref.current.open) ref.current.showModal();
  }, [sp]);
  if (!sp) return null;
  const max = Math.max(1, ...sp.teams.map((t) => t.view));
  return (
    <dialog ref={ref} className="dvkd-xem dvkd-team" onCancel={onDong} onClick={(e) => e.target === ref.current && onDong()}>
      <div className="dvkd-xem-trong">
        <button type="button" className="dvkd-xem-dong" aria-label="Đóng" onClick={onDong}>
          ×
        </button>
        <h3>
          {sp.spu_key} · {fmt.num(sp.video)} video · {fmt.num(sp.view)} lượt xem
        </h3>
        <p className="dvkd-phu">{sp.ten_san_pham}</p>
        <div className="dvkd-team-ds">
          {sp.teams.map((t) => (
            <details key={t.dv} open={sp.teams.length === 1}>
              <summary>
                <span className="dvkd-team-tat" aria-hidden>
                  {tenDv(t.dv).slice(0, 2).toUpperCase()}
                </span>
                <span className="dvkd-team-giua">
                  <strong>{tenDv(t.dv)}</strong>
                  <span className="dvkd-phu">
                    {fmt.num(t.video)} video · {fmt.num(t.kenh.length)} kênh
                  </span>
                  <span className="dvkd-team-thanh">
                    <i style={{ width: `${(t.view / max) * 100}%` }} />
                  </span>
                </span>
                <span className="dvkd-team-view">
                  <strong>{fmt.num(t.view)}</strong>
                  <span className="dvkd-phu">lượt xem</span>
                </span>
              </summary>
              <ul>
                {[...t.kenh]
                  .sort((a, b) => b.view - a.view)
                  .map((k) => (
                    <li key={k.id}>
                      <span>{k.ten}</span>
                      <span className="muted">{fmt.num(k.video)} video</span>
                      <strong>{fmt.num(k.view)}</strong>
                    </li>
                  ))}
              </ul>
            </details>
          ))}
        </div>
      </div>
    </dialog>
  );
}

const NAVY = '#252e80';
const NAVY_SOFT = 'rgba(37,46,128,0.28)';

function DonViKinhDoanh({ filters }) {
  const { data, error, loading, refreshing } = useApi('/api/dvkd', filters);
  const [dvFocus, setDvFocus] = useState('');
  const [spXem, setSpXem] = useState(null);
  const [spTeam, setSpTeam] = useState(null);
  // Bấm lại đúng team → bỏ chọn.
  const toggleDv = useCallback((dv) => setDvFocus((c) => (c === dv ? '' : dv)), []);
  const units = data?.units || [];

  const drawDt = useCallback(
    (canvas) => {
      const us = (data?.units || []).filter((u) => u.don);
      if (!us.length) return;
      bar(canvas, us.map((u) => u.dv), us.map((u) => u.dt), {
        colors: us.map((u) => (!dvFocus || dvFocus === u.dv ? NAVY : NAVY_SOFT)),
        hideGrid: true,
        horizontal: true,
        thick: false,
        onClick: (label) => toggleDv(label),
      });
    },
    [data, dvFocus, toggleDv]
  );

  // Mã đã bán + mã có video trong kỳ lọc, gộp theo SPU.
  const tf = data?.traffic;
  const dtRows = useMemo(() => {
    const dung = (r) => !dvFocus || r.dv === dvFocus;
    const m = new Map();
    const get = (r) => {
      if (!m.has(r.spu_key)) {
        const n = tf?.ok ? 0 : null;
        m.set(r.spu_key, { ...data.spu_info?.[r.spu_key], spu_key: r.spu_key, ten_san_pham: r.ten_san_pham, sl: 0, team: n, teams: [], video: n, view: n, like: n, comment: n });
      }
      return m.get(r.spu_key);
    };
    for (const r of data?.spu_ban || []) if (dung(r)) get(r).sl += r.sl;
    for (const r of tf?.rows || []) {
      if (!dung(r)) continue;
      const x = get(r);
      x.team += 1; // mỗi dòng là một đơn vị × SPU
      x.teams.push({ dv: r.dv, video: r.video, view: r.view, kenh: r.kenh || [] });
      for (const k of ['video', 'view', 'like', 'comment']) x[k] += r[k];
    }
    // Đang lọc một mã không bán, không video trong kỳ → vẫn hiện để xem tồn.
    const loc = data?.spu_loc;
    const inf = loc && data.spu_info?.[loc];
    if (inf?.ten && !m.has(loc)) get({ spu_key: loc, ten_san_pham: inf.ten });
    // Global: chọn team nào thì tồn, có thể bán theo kho của team đó.
    const tonDv = dvFocus && data?.ton_dv?.[dvFocus];
    if (tonDv) for (const x of m.values()) [x.ton, x.co_the_ban] = tonDv[x.spu_key] || [null, null];
    for (const x of m.values()) x.teams.sort((a, b) => b.view - a.view);
    return [...m.values()].sort((a, b) => b.sl - a.sl || (b.view || 0) - (a.view || 0));
  }, [data, tf, dvFocus]);

  const tongK = useMemo(
    () =>
      units.reduce(
        (a, u) => ({ don: a.don + u.don, dt: a.dt + u.dt, dt_prev: a.dt_prev + u.dt_prev, sl: a.sl + u.sl }),
        { don: 0, dt: 0, dt_prev: 0, sl: 0 }
      ),
    [units]
  );
  const theoTeam = useCallback((ds) => (dvFocus ? (ds || []).filter((p) => p.dv === dvFocus) : ds || []), [dvFocus]);
  const pages = useMemo(() => theoTeam(data?.kenh || data?.pages), [data, theoTeam]);
  const trang = useMemo(() => theoTeam(data?.trang_traffic), [data, theoTeam]);

  if (error && !data) return <div className="error">{error}</div>;
  if (!data) {
    if (loading) return <PageLoading />;
    return <div className="loading">Không có dữ liệu.</div>;
  }
  if (data.supported === false) {
    return <div className="loading">{data.message || 'Trang này chỉ có cho Việt Nam.'}</div>;
  }
  if (data.error) return <div className="error">{data.error}</div>;

  const laGlobal = !!data.ton_dv;
  const tenDv = (dv) => units.find((u) => u.dv === dv)?.ten || dv;
  const chuaGanTong = (data.chua_gan || []).reduce((s, g) => s + g.dt, 0);

  return (
    <div className="page-stack dvkd-page page-refetch-host">
      <RefetchOverlay show={refreshing} />
      <XemAnh sp={spXem} onDong={() => setSpXem(null)} />
      <XemTeam sp={spTeam} tenDv={tenDv} onDong={() => setSpTeam(null)} />
      <div className={`kpi-row kpi-row-6 dvkd-kpis${laGlobal ? ' is-3' : ' is-5'}`}>
        {units.map((u) => (
          <Kpi
            key={u.dv}
            label={u.ten ? `${u.dv} · ${u.ten}` : u.dv}
            icon={Ico.team}
            value={u.don ? fmt.money(u.dt) : '—'}
            tone={u.pct == null ? undefined : u.pct >= 0 ? 'good' : 'bad'}
            sub={u.don ? `${fmt.num(u.don)} đơn${pctText(u.pct)}` : 'Không có đơn trên dash'}
            hoverTitle={`TB ${fmt.money(u.tb_don)}/đơn. Cùng kỳ tháng trước: ${fmt.money(u.dt_prev)} · ${fmt.num(u.don_prev)} đơn. Bấm để xem chi tiết ${u.dv}.`}
            onClick={() => toggleDv(u.dv)}
            className={dvFocus === u.dv ? 'is-active' : ''}
          />
        ))}
        <Kpi
          label={data.nhan_tong || 'Tổng các đơn vị'}
          icon={Ico.money}
          value={fmt.money(tongK.dt)}
          sub={`${fmt.num(tongK.don)} đơn${laGlobal ? '' : ` · ${fmt.pct(data.tong_dt ? tongK.dt / data.tong_dt : 0)} toàn VN`}`}
          tip={laGlobal ? undefined : `DT chốt toàn VN trong kỳ: ${fmt.money(data.tong_dt)} (${fmt.num(data.tong_don)} đơn).`}
        />
      </div>

      <div className="card table-card dvkd-detail">
        <div className="dvkd-card-head">
          <h2>
            Sản phẩm &amp; traffic
            {tf && !tf.ok ? <span className="muted"> · {tf.loi}</span> : null}
          </h2>
          <div className="seg seg-sm">
            {['', ...units.map((u) => u.dv)].map((k) => (
              <button
                key={k || 'all'}
                type="button"
                className={`seg-btn${dvFocus === k ? ' on' : ''}`}
                onClick={() => setDvFocus(k)}
              >
                {k || 'Tất cả'}
              </button>
            ))}
          </div>
        </div>
        <DataTable
          searchPlaceholder="Tìm SPU / tên…"
          rows={dtRows}
          pageSize={5000}
          wrapClassName="dvkd-bang"
          columns={[
            {
              key: 'spu_key',
              label: 'Mã SPU',
              search: true,
              render: (r) => (
                <>
                  <strong className="dvkd-ma" title={r.spu_key}>{r.spu_key}</strong>
                  {r.ma_con ? <span className="dvkd-phu">{fmt.num(r.ma_con)} mã con</span> : null}
                </>
              ),
            },
            {
              key: 'ten_san_pham',
              label: 'Tên sản phẩm',
              search: true,
              render: (r) => (
                <div className="dvkd-sp">
                  <AnhSpu key={r.anh || r.spu_key} src={r.anh} ten={r.ten_san_pham} onXem={() => setSpXem(r)} />
                  <div>
                    <span className="dvkd-ten" title={r.ten_san_pham}>{r.ten_san_pham || '—'}</span>
                    {r.loai ? <span className="dvkd-phu">{r.loai}</span> : null}
                  </div>
                </div>
              ),
            },
            ...[
              ['ton', 'Tồn kho'],
              ['co_the_ban', 'Có thể bán'],
              ['sl', 'SL bán'],
              ['video', 'Video'],
              ['team', 'Team đăng'],
              ['view', 'Traffic'],
              ['like', 'Like'],
              ['comment', 'Comment'],
            ].map(([k, label]) => ({
              key: k,
              label,
              className: 'num',
              sort: true,
              sortValue: (r) => r[k] ?? -1e9,
              tip: TIP[k]?.(data),
              render: (r) =>
                k === 'team' && r.team ? (
                  <button
                    type="button"
                    className="dvkd-team-nut"
                    title={`${r.teams.map((t) => tenDv(t.dv)).join(', ')} — bấm để xem video theo team`}
                    onClick={() => setSpTeam(r)}
                  >
                    {fmt.num(r.team)}
                  </button>
                ) : r[k] ? fmt.num(r[k]) : ( <span className="muted">{r[k] == null ? '—' : 0}</span>
                ),
            })),
          ]}
          footer={[
            { content: `Tổng ${fmt.num(dtRows.length)} mã`, colSpan: 2 },
            { content: tongTraffic(dtRows, 'ton'), className: 'num' },
            { content: tongTraffic(dtRows, 'co_the_ban'), className: 'num' },
            { content: fmt.num(dtRows.reduce((x, r) => x + r.sl, 0)), className: 'num' },
            { content: tongTraffic(dtRows, 'video'), className: 'num' },
            { content: '' },
            { content: tongTraffic(dtRows, 'view'), className: 'num' },
            { content: tongTraffic(dtRows, 'like'), className: 'num' },
            { content: tongTraffic(dtRows, 'comment'), className: 'num' },
          ]}
        />
      </div>

      <div className="dvkd-main">
        <div className="card dvkd-chart-card">
          <div className="dvkd-card-head">
            <h2>Doanh thu theo đơn vị</h2>
          </div>
          <ChartCanvas draw={drawDt} className="dvkd-chart" />
        </div>
        <div className="card table-card dvkd-pages">
          <div className="table-card-head">
            <h2>
              {laGlobal ? 'Doanh thu theo kênh bán' : 'Doanh thu & traffic theo page'}
              {dvFocus ? <span className="muted"> · {dvFocus}</span> : null}
            </h2>
            {dvFocus ? (
              <button type="button" className="linkish" onClick={() => setDvFocus('')}>
                Bỏ lọc {dvFocus}
              </button>
            ) : null}
          </div>
          <DataTable
            searchPlaceholder={laGlobal ? undefined : 'Tìm page…'}
            rows={pages}
            columns={[
              { key: 'dv', label: 'Đơn vị', sort: true, sortValue: (r) => r.dv },
              ...(laGlobal
                ? [{ key: 'kenh', label: 'Kênh bán' }]
                : [{ key: 'page', label: 'Page / kênh', search: true }]),
              { key: 'don', label: 'Đơn', className: 'num', sort: true, sortValue: (r) => r.don, render: (r) => fmt.num(r.don) },
              { key: 'dt', label: 'Doanh thu', className: 'num', sort: true, sortValue: (r) => r.dt, render: (r) => fmt.money(r.dt) },
              ...(laGlobal
                ? []
                : [
                    ['video', 'Video'],
                    ['view', 'Traffic'],
                  ].map(([k, label]) => ({ key: k, label, className: 'num', sort: true, sortValue: (r) => r[k] ?? -1, render: (r) => fmt.num(r[k]) }))),
            ]}
          />
        </div>
      </div>

      {laGlobal ? (
      <div className="card table-card">
        <div className="table-card-head">
          <h2>
            Traffic theo page
            {dvFocus ? <span className="muted"> · {dvFocus}</span> : null}
          </h2>
        </div>
        <DataTable
          rows={trang}
          columns={[
            { key: 'dv', label: 'Đơn vị', sort: true, sortValue: (r) => r.dv },
            { key: 'page', label: 'Page' },
            ...[
              ['video', 'Video'],
              ['view', 'Traffic'],
              ['like', 'Like'],
              ['comment', 'Comment'],
            ].map(([k, label]) => ({ key: k, label, className: 'num', sort: true, sortValue: (r) => r[k], render: (r) => fmt.num(r[k]) })),
          ]}
        />
        {data.kenh_chua_ro?.length ? (
          <p className="page-note">
            Trùng tên ở nhiều đơn vị, chưa tính cho team nào:{' '}
            {data.kenh_chua_ro.map((k) => `${k.page} (${fmt.num(k.video)} video, ${fmt.num(k.view)} lượt xem)`).join(' · ')}
          </p>
        ) : null}
      </div>
      ) : (
      <div className="card table-card">
        <div className="table-card-head">
          <h2>Chưa gán được đơn vị</h2>
          <span className="muted">
            {fmt.money(chuaGanTong)} · {fmt.pct(data.tong_dt ? chuaGanTong / data.tong_dt : 0)}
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
          <p
            className="page-note"
            title={data.page_chua_co.map((p) => `${p.page} (${fmt.num(p.don)} đơn · ${fmt.money(p.dt)})`).join('\n')}
          >
            {fmt.num(data.page_chua_co.length)} page có đơn chưa có trong danh sách kênh theo team
          </p>
        ) : null}
        {tf?.chua_co?.length ? (
          <p className="page-note">
            Kênh có video chưa có trong danh sách:{' '}
            {tf.chua_co.map((k) => `${k.page} (${fmt.num(k.video)} video, ${fmt.num(k.view)} lượt xem)`).join(' · ')}
          </p>
        ) : null}
      </div>
      )}

      {data.ma_canh_bao?.length ? (
        <div className="card table-card dvkd-canh-bao">
          <div className="table-card-head">
            <h2>Mã trên video không có trong danh mục</h2>
            <span className="muted">Chưa tính vào bảng trên</span>
          </div>
          <DataTable
            rows={data.ma_canh_bao}
            columns={[
              { key: 'ma', label: 'Mã trên video', render: (r) => <strong>{r.ma}</strong> },
              { key: 'goi_y', label: 'Có thể là', render: (r) => r.goi_y || '—' },
              { key: 'dv', label: 'Đơn vị', render: (r) => r.dv || '—' },
              { key: 'page', label: 'Page' },
              { key: 'video', label: 'Video', className: 'num', sort: true, sortValue: (r) => r.video, render: (r) => fmt.num(r.video) },
              { key: 'view', label: 'Traffic', className: 'num', sort: true, sortValue: (r) => r.view, render: (r) => fmt.num(r.view) },
            ]}
          />
        </div>
      ) : null}
    </div>
  );
}

export default memo(DonViKinhDoanh);
