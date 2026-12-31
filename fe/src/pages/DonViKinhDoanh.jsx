import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useApi } from '../lib/useApi';
import { fmt } from '../lib/format';
import { bar } from '../lib/charts';
import BadgePk from '../components/BadgePk';
import ChartCanvas from '../components/ChartCanvas';
import DataTable from '../components/DataTable';
import Kpi from '../components/Kpi';
import PageLoading, { RefetchOverlay } from '../components/PageLoading';
import { KpiNhom80, KpiSpuCoBan, PhanKhucNhom, TopSpu } from '../components/SanPhamPhan';
import XemTeam from '../components/XemTeam';
import LocTich from '../components/LocTich';
import LyDoTangGiam, { chuTangGiam, lechGia } from '../components/LyDoTangGiam';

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
const TANG_GIA = 0.1; // Việt Nam: giá tăng từ 10% mới báo
const TIP = {
  phan_khuc: (d) => `Theo số bán 30 ngày đến ${ngayVn(d.ton_ngay || d.to)} của cả ${d.ton_dv ? 'Global' : 'Việt Nam, gộp mọi kho'}: từ 30 là Bán chạy, 10–29 Bán thường, 1–9 Bán chậm, 0 Tồn xấu. Hàng chế tác xét 60 ngày.`,
  sl_30: (d) => `Số bán 30 ngày đến ${ngayVn(d.ton_ngay || d.to)}, hàng chế tác 60 ngày. ${d.ton_dv ? 'Chọn team thì chỉ tính kho của team đó.' : 'Theo kho đang lọc, không chia theo team.'}`,
  dang_ve: (d) => `Số còn thiếu trên PO mới nhất, hàng chưa về kho. PO không chia theo team nên chọn team nào cũng là số chung của ${d.ton_dv ? 'Global' : 'Việt Nam'}.`,
  ton: (d) => `Tồn cuối ngày ${ngayVn(d.ton_ngay)}, ${d.ton_dv ? 'theo kho của team đang chọn' : 'theo kho đang lọc, không chia theo team'}.`,
  co_the_ban: (d) =>
    d.co_the_ban_ngay
      ? `Tồn trừ hàng đang giữ cho đơn, theo ${d.ton_dv ? 'POS' : 'Sapo'} sáng ${ngayVn(d.co_the_ban_ngay)}.`
      : `Không có số ${d.ton_dv ? 'POS' : 'Sapo'} lưu cho ngày này.`,
  tang_giam: () =>
    `Số bán 30 ngày đến ngày cuối bộ lọc so với 30 ngày liền trước, trừ đơn hủy và hoàn. Bấm vào số để xem lý do. In đậm khi lệch từ 50%. Giá cao / thấp: giá so với Việt Nam lệch từ 20% so với mức thường của nước đó.`,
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

/** Global: số của trang Sản phẩm & phân khúc, chọn team nào thì lấy kho của team đó. */
const KHO_DV = { 'ĐVKD 9': 'KHO THÁI LAN', 'ĐVKD 10': 'KHO NHẬT BẢN|KHO NHẬT BẢN KHÔNG VAT', 'Team Mỹ': 'KHO MỸ' };
function locTheoTeam(filters, dv) {
  if (!KHO_DV[dv]) return filters;
  const kho = KHO_DV[dv].split('|');
  const dangLoc = filters.kho && filters.kho !== 'All' ? kho.filter((k) => filters.kho.split('|').includes(k)) : kho;
  return dangLoc.length ? { ...filters, kho: dangLoc.join('|') } : filters;
}

function KpiSanPham({ filters }) {
  const { data, error } = useApi('/api/san-pham', filters);
  if (!data) return ['SPU có bán', 'Nhóm đạt 80% DT'].map((x) => <Kpi key={x} label={x} value={error ? '—' : '…'} />);
  const hint = data.compare_label || data.trend?.label || 'cùng kỳ tháng trước';
  return (
    <>
      <KpiSpuCoBan data={data} compareHint={hint} />
      <KpiNhom80 data={data} compareHint={hint} />
    </>
  );
}

function BangSanPham({ filters, ghiChu }) {
  const { data, error, loading, refreshing } = useApi('/api/san-pham', filters);
  if (!data) return error ? <div className="error">{error}</div> : loading ? <PageLoading inline>Đang tải…</PageLoading> : null;
  return (
    <div className="dvkd-sp-phan page-refetch-host">
      <RefetchOverlay show={refreshing} />
      <PhanKhucNhom data={data} filters={filters} isGlobal ghiChu={ghiChu} />
      <TopSpu data={data} isGlobal />
    </div>
  );
}

/** Mã win lùi từ ngày cuối kỳ lọc. Chọn đơn vị nào thì chỉ tính view và số bán của đơn vị đó. */
function dongMaWin(data, dv) {
  const w = data?.ma_win;
  if (!w) return [];
  const m = new Map();
  const lay = (r) => {
    if (!m.has(r.spu_key)) {
      const i = data.spu_info?.[r.spu_key];
      m.set(r.spu_key, { ...i, spu_key: r.spu_key, ten_san_pham: i?.ten || r.ten || '', view: w.view_ok ? 0 : null, ban: 0, trang: [] });
    }
    return m.get(r.spu_key);
  };
  const dung = (r) => !dv || r.dv === dv;
  for (const r of w.ban) if (dung(r)) lay(r).ban += r.sl;
  for (const r of w.view) {
    if (!dung(r)) continue;
    const x = lay(r);
    x.view += r.view;
    x.trang.push(r);
  }
  // Global: chọn team nào thì có thể bán theo kho của team đó.
  const tonDv = dv && data.ton_dv?.[dv];
  if (tonDv) for (const x of m.values()) x.co_the_ban = tonDv[x.spu_key]?.[1] ?? null;
  return [...m.values()]
    .map((x) => ({ ...x, win_view: x.view > w.muc_view, win_ban: x.ban > w.muc_ban, trang: x.trang.sort((a, b) => b.view - a.view) }))
    .filter((x) => x.win_view || x.win_ban)
    .sort((a, b) => b.win_view - a.win_view || b.ban - a.ban || b.view - a.view);
}

function BangMaWin({ data, dv, onXem }) {
  const rows = useMemo(() => dongMaWin(data, dv), [data, dv]);
  const w = data.ma_win;
  if (!w) return null;
  const ngan = (d) => ngayVn(d).slice(0, 5);
  const so = (v, dam) => (v == null ? <span className="muted">—</span> : dam ? <strong>{fmt.num(v)}</strong> : fmt.num(v));
  const tenTrang = (t) => `${t.page}${t.dv ? ` (${t.dv})` : ' (chưa gán đơn vị)'}`;
  return (
    <DataTable
      searchPlaceholder="Tìm SPU / tên…"
      rows={rows}
      pageSize={500}
      columns={[
        { key: 'spu_key', label: 'Mã SPU', search: true, render: (r) => <strong>{r.spu_key}</strong> },
        {
          key: 'ten_san_pham',
          label: 'Tên sản phẩm',
          search: true,
          render: (r) => (
            <div className="dvkd-sp">
              <AnhSpu key={r.anh || r.spu_key} src={r.anh} ten={r.ten_san_pham} onXem={() => onXem(r)} />
              <span className="dvkd-ten" title={r.ten_san_pham}>{r.ten_san_pham || '—'}</span>
            </div>
          ),
        },
        {
          key: 'win',
          label: 'Win',
          sort: true,
          sortValue: (r) => (r.win_view ? 2 : 0) + (r.win_ban ? 1 : 0),
          tip: `Traffic: trên ${fmt.num(w.muc_view)} view trong 3 ngày. Bán: trên ${fmt.num(w.muc_ban)} sản phẩm trong 7 ngày.`,
          render: (r) => [r.win_view && 'Traffic', r.win_ban && 'Bán'].filter(Boolean).join(' + '),
        },
        {
          key: 'view',
          label: 'View 3N',
          className: 'num',
          sort: true,
          sortValue: (r) => r.view ?? -1,
          tip: `View đến nay của video đăng ${ngan(w.view_tu)}–${ngan(w.den)}, tính mọi page của cả Việt Nam và Global, kể cả page chưa gán đơn vị.`,
          render: (r) => so(r.view, r.win_view),
        },
        {
          key: 'trang',
          label: 'Page nhiều view nhất',
          render: (r) =>
            r.trang.length ? (
              <span title={r.trang.map((t) => `${tenTrang(t)}: ${fmt.num(t.video)} video, ${fmt.num(t.view)} view`).join('\n')}>
                {tenTrang(r.trang[0])}
              </span>
            ) : (
              <span className="muted">—</span>
            ),
        },
        {
          key: 'ban',
          label: 'Bán 7N',
          className: 'num',
          sort: true,
          sortValue: (r) => r.ban,
          tip: `Số bán ${ngan(w.ban_tu)}–${ngan(w.den)} của ${data.ton_dv ? 'Global' : 'Việt Nam'}, trừ đơn hủy và hoàn.`,
          render: (r) => so(r.ban, r.win_ban),
        },
        { key: 'co_the_ban', label: 'Có thể bán', className: 'num', sort: true, sortValue: (r) => r.co_the_ban ?? -1e9, tip: TIP.co_the_ban(data), render: (r) => so(r.co_the_ban) },
        { key: 'dang_ve', label: 'Đang về', className: 'num', sort: true, sortValue: (r) => r.dang_ve ?? -1, tip: TIP.dang_ve(data), render: (r) => so(r.dang_ve) },
      ]}
    />
  );
}

/** Gộp các page thành một dòng cho mỗi kênh (Facebook, Instagram, Shopify…). Kênh API chưa có số video thì để null. */
function gopKenh(ds) {
  const m = new Map();
  for (const r of ds) {
    const kenh = r.nen || String(r.kenh).replace(' (đơn không ghi page)', '');
    const k = kenh.toLowerCase();
    if (!m.has(k)) m.set(k, { kenh, video: null, view: null, like: null, comment: null, don: 0, dt: 0 });
    const x = m.get(k);
    for (const c of ['video', 'view', 'like', 'comment']) if (r[c] != null) x[c] = (x[c] || 0) + r[c];
    x.don += r.don;
    x.dt += r.dt;
  }
  return [...m.values()].sort((a, b) => b.dt - a.dt);
}

function BangKenh({ rows }) {
  return (
    <DataTable
      rows={rows}
      columns={[
      { key: 'kenh', label: 'Kênh' },
      ...[
        ['video', 'Video', 'Video có gắn mã sản phẩm, đăng trong khoảng ngày lọc. Hiện chỉ có số của page Facebook, kênh khác để —.'],
        ['view', 'Traffic'],
        ['like', 'Like'],
        ['comment', 'Comment'],
      ].map(([k, label, tip]) => ({
        key: k,
        label,
        tip,
        className: 'num',
        sort: true,
        sortValue: (r) => r[k] ?? -1,
        render: (r) => (r[k] == null ? <span className="muted">—</span> : fmt.num(r[k])),
      })),
      { key: 'don', label: 'Đơn', className: 'num', sort: true, sortValue: (r) => r.don, render: (r) => fmt.num(r.don) },
      { key: 'dt', label: 'Doanh thu', className: 'num', sort: true, sortValue: (r) => r.dt, render: (r) => fmt.money(r.dt) },
      ]}
    />
  );
}

const NAVY = '#252e80';
const NAVY_SOFT = 'rgba(37,46,128,0.28)';

function DonViKinhDoanh({ filters, projects }) {
  const { data, error, loading, refreshing } = useApi('/api/dvkd', filters);
  const [dvFocus, setDvFocus] = useState('');
  const [spXem, setSpXem] = useState(null);
  const [spTeam, setSpTeam] = useState(null);
  const [spLyDo, setSpLyDo] = useState(null);
  const [locCb, setLocCb] = useState([]); // Global: các mục đang tích ở cột Cảnh báo
  // Bấm lại đúng team → bỏ chọn.
  const toggleDv = useCallback((dv) => setDvFocus((c) => (c === dv ? '' : dv)), []);
  const units = data?.units || [];
  const locSp = useMemo(() => locTheoTeam(filters, dvFocus), [filters, dvFocus]);
  const { data: tg, error: tgLoi, loading: tgTai } = useApi('/api/tang-giam', locSp);
  const tgMa = useMemo(() => {
    const m = new Map((tg?.rows || []).map((r) => [r.spu_key, r]));
    if (m.has('B0084')) m.set('B0049', m.get('B0084')); // đổi mã, số bán đã gộp
    return m;
  }, [tg]);
  const xemCaHai = !projects?.length || ['vietnam', 'global'].every((p) => projects.includes(p));
  const locGia = useMemo(() => ({ from: filters.from, to: filters.to }), [filters.from, filters.to]); // mức thường tính trên mọi mã
  const { data: soGia } = useApi('/api/so-gia', locGia, { tat: !xemCaHai });
  const canhBao = useMemo(() => {
    const m = new Map();
    if (!data?.ton_dv) return m;
    for (const [k, x] of tgMa) {
      const lech = lechGia(x, soGia);
      const ds = [lech.cao.length && 'cao', lech.thap.length && 'thap', x.canh_bao === 'giam' && 'luong'].filter(Boolean);
      if (ds.length) m.set(k, { lech, ds });
    }
    return m;
  }, [data, tgMa, soGia]);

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
    // Mã đang về mà kỳ này chưa bán, chưa có video vẫn hiện.
    if (!dvFocus) for (const k of data?.spu_po || []) if (!m.has(k)) get({ spu_key: k, ten_san_pham: data.spu_info?.[k]?.ten || '' });
    // Global: mã đang bị cảnh báo mà ngày lọc không bán cái nào vẫn hiện, để không sót.
    if (data?.ton_dv)
      for (const [k, x] of tgMa) if ((x.canh_bao === 'giam' || (locCb.length && canhBao.get(k)?.ds.some((c) => locCb.includes(c)))) && !m.has(k) && data?.spu_info?.[k]) get({ spu_key: k, ten_san_pham: data.spu_info[k].ten || x.ten_san_pham });
    // Global: chọn team nào thì tồn, có thể bán, SL 30 ngày theo kho của team đó.
    const tonDv = dvFocus && data?.ton_dv?.[dvFocus];
    if (tonDv) for (const x of m.values()) [x.ton, x.co_the_ban, x.sl_30] = tonDv[x.spu_key] || [null, null, null];
    for (const x of m.values()) x.teams.sort((a, b) => b.view - a.view);
    return [...m.values()].sort((a, b) => b.sl - a.sl || (b.view || 0) - (a.view || 0));
  }, [data, tf, dvFocus, tgMa, canhBao, locCb]);

  const hienRows = useMemo(
    () => (tg && data?.ton_dv && locCb.length ? dtRows.filter((r) => canhBao.get(r.spu_key)?.ds.some((c) => locCb.includes(c))) : dtRows),
    [data, dtRows, locCb, canhBao, tg]
  );

  const tongK = useMemo(
    () =>
      units.reduce(
        (a, u) => ({ don: a.don + u.don, dt: a.dt + u.dt, dt_prev: a.dt_prev + u.dt_prev, sl: a.sl + u.sl }),
        { don: 0, dt: 0, dt_prev: 0, sl: 0 }
      ),
    [units]
  );
  const theoTeam = useCallback((ds) => (dvFocus ? (ds || []).filter((p) => p.dv === dvFocus) : ds || []), [dvFocus]);
  const kenhGop = useMemo(() => gopKenh(theoTeam(data?.kenh)), [data, theoTeam]);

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
  // Global: bỏ chữ (Thái), (Nhật) sau tên đơn vị.
  const tenGon = (u) => (laGlobal ? u.ten.replace(/\s*\(.*\)$/, '') : u.ten);
  const tenDv = (dv) => {
    const u = units.find((x) => x.dv === dv);
    return (u && tenGon(u)) || dv;
  };
  const oTangGiam = (r) => {
    const x = tgMa.get(r.spu_key);
    if (!x) return <span className="muted">{tgTai && !tg && !tgLoi ? '…' : '—'}</span>;
    const lop = x.canh_bao === 'tang' ? ' is-tang' : x.canh_bao === 'giam' ? ' is-giam' : '';
    return (
      <button type="button" className={`dvkd-team-nut${lop}`} title="Bấm để xem lý do" onClick={() => setSpLyDo(x)}>
        {chuTangGiam(x)}
      </button>
    );
  };
  // Việt Nam không có cột Cảnh báo, chỉ báo mã tăng giá bất ngờ.
  const tangGia = laGlobal ? [] : (tg?.rows || []).filter((x) => x.gia_doi >= TANG_GIA).sort((a, b) => b.gia_doi - a.gia_doi);
  const soMa = (id) => [...canhBao].filter(([k, x]) => x.ds.includes(id) && data.spu_info?.[k]).length;
  const mucCb = [
    ...(xemCaHai
      ? [
          { id: 'cao', ten: 'Giá cao hơn mức thường', so: soMa('cao') },
          { id: 'thap', ten: 'Giá thấp hơn mức thường', so: soMa('thap') },
        ]
      : []),
    { id: 'luong', ten: 'Lượng bán bất thường', so: soMa('luong') },
  ];
  const chuaGanTong = (data.chua_gan || []).reduce((s, g) => s + g.dt, 0);

  return (
    <div className="page-stack dvkd-page page-refetch-host">
      <RefetchOverlay show={refreshing} />
      <XemAnh sp={spXem} onDong={() => setSpXem(null)} />
      <XemTeam sp={spTeam} tenDv={tenDv} onDong={() => setSpTeam(null)} />
      <LyDoTangGiam
        sp={spLyDo}
        ky={tg?.ky || {}}
        soGia={xemCaHai ? locGia : null}
        lech={spLyDo ? canhBao.get(spLyDo.spu_key)?.lech : null}
        ghiChu={dvFocus && !laGlobal ? 'Số của cả Việt Nam, không chia theo team.' : ''}
        onDong={() => setSpLyDo(null)}
      />
      <div className={`kpi-row kpi-row-6 dvkd-kpis${laGlobal ? '' : ' is-1-hang'}`} style={laGlobal ? undefined : { '--so-o': units.length }}>
        {laGlobal ? <KpiSanPham filters={locSp} /> : null}
        {units.map((u) => (
          <Kpi
            key={u.dv}
            label={u.ten ? `${u.dv} · ${tenGon(u)}` : u.dv}
            icon={Ico.team}
            value={u.don ? fmt.money(u.dt) : '—'}
            tone={u.pct == null ? undefined : u.pct >= 0 ? 'good' : 'bad'}
            sub={u.don ? `${fmt.num(u.don)} đơn${pctText(u.pct)}` : 'Không có đơn trên dash'}
            hoverTitle={`TB ${fmt.money(u.tb_don)}/đơn. Cùng kỳ tháng trước: ${fmt.money(u.dt_prev)} · ${fmt.num(u.don_prev)} đơn. Bấm để xem chi tiết ${u.dv}.`}
            onClick={() => toggleDv(u.dv)}
            className={dvFocus === u.dv ? 'is-active' : ''}
          />
        ))}
        {laGlobal ? (
          <Kpi
            label={data.nhan_tong || 'Tổng các đơn vị'}
            icon={Ico.money}
            value={fmt.money(tongK.dt)}
            sub={`${fmt.num(tongK.don)} đơn`}
          />
        ) : null}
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
        {tangGia.length ? (
          <p className="dvkd-tang-gia" title="Giá khách trả của 30 ngày đến ngày cuối bộ lọc tăng từ 10% so với 30 ngày liền trước, so cùng loại hàng.">
            <strong>Tăng giá bất ngờ:</strong>
            {tangGia.map((x) => (
              <button key={x.spu_key} type="button" className="dvkd-team-nut" title={`${x.ten_san_pham} — bấm để xem giá`} onClick={() => setSpLyDo(x)}>
                {x.spu_key} +{fmt.num(x.gia_doi * 100)}%
              </button>
            ))}
          </p>
        ) : null}
        <DataTable
          searchPlaceholder="Tìm SPU / tên…"
          rows={hienRows}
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
            {
              key: 'phan_khuc',
              label: 'Phân khúc',
              sort: true,
              sortValue: (r) => r.phan_khuc || '',
              tip: TIP.phan_khuc(data),
              render: (r) => (r.phan_khuc ? <BadgePk pk={r.phan_khuc} /> : <span className="muted">—</span>),
            },
            ...[
              ['sl_30', 'SL 30N'],
              ['sl', 'SL bán'],
              ['ton', 'Tồn kho'],
              ['co_the_ban', 'Có thể bán'],
              ['dang_ve', 'Đang về'],
              ['video', 'Video'],
              ['team', 'Team đăng'],
              ['view', 'Traffic'],
              ...(laGlobal ? [['tang_giam', 'Cảnh báo']] : []),
            ].map(([k, label]) => ({
              key: k,
              label,
              headIcon: k === 'tang_giam' ? <LocTich ten={label} muc={mucCb} chon={locCb} onChange={setLocCb} /> : null,
              className: 'num',
              sort: true,
              sortValue: (r) => {
                if (k !== 'tang_giam') return r[k] ?? -1e9;
                const x = tgMa.get(r.spu_key);
                return x ? x.sl - x.sl_truoc : 0; // theo số cái tăng / giảm, để mã bán nhiều lên trước
              },
              tip: TIP[k]?.(data),
              render: (r) =>
                k === 'tang_giam' ? oTangGiam(r) :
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
            { content: `Tổng ${fmt.num(hienRows.length)} mã`, colSpan: 2 },
            { content: '' },
            { content: tongTraffic(hienRows, 'sl_30'), className: 'num' },
            { content: fmt.num(hienRows.reduce((x, r) => x + r.sl, 0)), className: 'num' },
            { content: tongTraffic(hienRows, 'ton'), className: 'num' },
            { content: tongTraffic(hienRows, 'co_the_ban'), className: 'num' },
            { content: tongTraffic(hienRows, 'dang_ve'), className: 'num' },
            { content: tongTraffic(hienRows, 'video'), className: 'num' },
            { content: '' },
            { content: tongTraffic(hienRows, 'view'), className: 'num' },
            ...(laGlobal ? [{ content: '' }] : []),
          ]}
        />
      </div>

      <div className={laGlobal ? undefined : 'dvkd-main'}>
        {laGlobal ? null : (
          <div className="card dvkd-chart-card">
            <div className="dvkd-card-head">
              <h2>Doanh thu theo đơn vị</h2>
            </div>
            <ChartCanvas draw={drawDt} className="dvkd-chart" />
          </div>
        )}
        <div className="card table-card dvkd-pages">
          <div className="table-card-head">
            <h2>
              Mã win
              {dvFocus ? <span className="muted"> · {dvFocus}</span> : null}
            </h2>
            {dvFocus ? (
              <button type="button" className="linkish" onClick={() => setDvFocus('')}>
                Bỏ lọc {dvFocus}
              </button>
            ) : null}
          </div>
          <BangMaWin data={data} dv={dvFocus} onXem={setSpXem} />
        </div>
      </div>

      {laGlobal ? <BangSanPham filters={locSp} ghiChu={dvFocus} /> : null}

      {laGlobal ? (
      <div className="card table-card">
        <div className="table-card-head">
          <h2>
            Traffic theo kênh
            {dvFocus ? <span className="muted"> · {dvFocus}</span> : null}
          </h2>
        </div>
        <BangKenh rows={kenhGop} />
        {data.kenh_chua_ro?.length ? (
          <p className="page-note">
            Trùng tên ở nhiều đơn vị, chưa tính cho team nào:{' '}
            {data.kenh_chua_ro.map((k) => `${k.page} (${fmt.num(k.video)} video, ${fmt.num(k.view)} lượt xem)`).join(' · ')}
          </p>
        ) : null}
      </div>
      ) : (
      <>
      <div className="card table-card">
        <div className="table-card-head">
          <h2>
            Traffic theo kênh
            {dvFocus ? <span className="muted"> · {dvFocus}</span> : null}
          </h2>
        </div>
        <BangKenh rows={kenhGop} />
      </div>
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
      </>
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
