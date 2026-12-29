/**
 * Đơn vị kinh doanh — Global: ĐVKD 9 Bangkok (Thái), ĐVKD 10 Tokyo (Nhật) và Team Mỹ.
 *
 * - Doanh thu, đơn, SL, tồn: chia theo kho. Kho Thái = ĐVKD 9; hai kho Nhật (có VAT + không VAT) = ĐVKD 10; kho Mỹ = Team Mỹ.
 *   Doanh thu từ fact_doanh_thu (khớp DT chốt trang Tổng quan Global); bỏ hộp và dịch vụ khỏi bảng sản phẩm.
 * - Traffic: kênh → team theo donVi.js . Kênh chưa có trong sheet: tên chữ Nhật → ĐVKD 10, chữ Thái → ĐVKD 9.
 *   Tên trùng ở cả hai team → không gán, liệt kê ở kenh_chua_ro.
 * - Kênh bán: page ghi trên đơn POS (scripts/nap_don_doi_global.js), ghép video theo mã page. Đơn không có page → theo nguồn đơn (Shopify, Line…).
 *   API video chỉ có page Facebook → kênh khác để trống số video.
 */
const fs = require('fs');
const { dbQuery } = require('./db');
const { duongDan } = require('./tepDuLieu');
const { SQL_DT_CHOT_GLOBAL } = require('./dtChot');
const { thongTinSpu } = require('./anhSpu');
const { themKenh } = require('./maTraffic');
const { dvKenh, DV_THAI, DV_NHAT, DV_MY } = require('./donVi');

const DON_VI = [DV_THAI, DV_NHAT, DV_MY];
const TEN = { [DV_THAI]: 'Bangkok (Thái)', [DV_NHAT]: 'Tokyo (Nhật)', [DV_MY]: '' };
const sqlDv = (kho) => `CASE WHEN ${kho} LIKE 'KHO NHẬT BẢN%' THEN '${DV_NHAT}' WHEN ${kho} = 'KHO THÁI LAN' THEN '${DV_THAI}' WHEN ${kho} = 'KHO MỸ' THEN '${DV_MY}' END`;
// Quà kèm (hộp, khăn, nước rửa): đơn chỉ có quà thì không đếm — cùng cách với số đơn trang Tổng quan.
const LA_QUA = `(coalesce(d.loai_ma,'') = 'Hộp/Phụ kiện' OR coalesce(nullif(btrim(x.ten_san_pham),''), d.ten_san_pham, '')
  ~* '^h[ộo]p([[:space:]]|$)|kh[ăa]n[[:space:]]*lau|n[ưu][ớo]c[[:space:]]*r[ửu]a')`;
const LA_HOP = `(upper(left(btrim(coalesce(x.spu_key,'')),2)) IN ('HK','H0') OR coalesce(d.loai_ma,'') = 'Hộp/Phụ kiện')`;
// Dòng không gắn mã, nước rửa bạc, bộ đo ni: POS không tính vào doanh thu → tiền bỏ để khớp trang Tổng quan.
const KHONG_TIEN = `(${LA_HOP} OR x.spu_key IN ('KHONG_XAC_DINH','NRB001','C500391'))`;
const LA_DV = `coalesce(d.phan_khuc,'') = 'Dịch vụ/Đặt hàng'`;

function teamCuaKenh(id, ten) {
  const ds = dvKenh(id, ten);
  if (ds.length) {
    const g = ds.filter((x) => DON_VI.includes(x));
    if (!g.length) return { dv: null, bo: true }; // kênh của Việt Nam
    return ds.length === 1 ? { dv: g[0] } : { dv: null };
  }
  const nhat = /[\u3040-\u30ff\u4e00-\u9fff]/.test(ten || '');
  const thai = /[\u0e00-\u0e7f]/.test(ten || '');
  if (nhat !== thai) return { dv: nhat ? DV_NHAT : DV_THAI };
  return { dv: null, bo: true };
}

/** Đơn → page, đọc từ file nạp hằng ngày. Chưa có file thì mọi đơn xếp theo nguồn đơn. */
function docPageDon() {
  try {
    const { page, don } = JSON.parse(fs.readFileSync(duongDan('page_don_global'), 'utf8'));
    return { page, don };
  } catch {
    return { page: {}, don: {} };
  }
}

const nenCuaPage = (id) => (/^igo_/.test(id) ? 'Instagram' : /^ttm_/.test(id) ? 'Tiktok' : /^yt_/.test(id) ? 'Youtube' : 'Facebook');

/** Mỗi page (hoặc nguồn đơn) một dòng: số video, đơn, doanh thu. Page có video mà chưa có đơn vẫn hiện. */
function gomKenh(don, trang, trafficOk) {
  const { page, don: donPage } = docPageDon();
  const m = new Map();
  const lay = (dv, id, kenh, nen) => {
    const k = `${dv}|${id || kenh}`;
    if (!m.has(k)) m.set(k, { dv, kenh, nen, video: trafficOk && id && nen === 'Facebook' ? 0 : null, don: 0, dt: 0 });
    return m.get(k);
  };
  for (const r of don) {
    const id = donPage[r.order_id];
    const x = id ? lay(r.dv, id, page[id], nenCuaPage(id)) : lay(r.dv, null, /^(facebook|instagram|tiktok)$/i.test(r.kenh) ? r.kenh + ' (đơn không ghi page)' : r.kenh, '');
    x.don += r.dem_don ? 1 : 0;
    x.dt += r.dt;
  }
  for (const t of trang) lay(t.dv, String(t.id), t.page, 'Facebook').video = t.video;
  return [...m.values()].sort((a, b) => b.dt - a.dt || (b.video || 0) - (a.video || 0));
}

function gomTraffic(t, laMaLoc) {
  if (!t.ok) return { traffic: { ok: false, loi: t.loi, rows: [] }, trang: [], chuaRo: [] };
  const rows = new Map();
  const trang = new Map();
  const chuaRo = new Map();
  const cong = (m, k, goc, c) => {
    if (!m.has(k)) m.set(k, { ...goc, video: 0, view: 0, like: 0, comment: 0 });
    const x = m.get(k);
    x.video += Number(c.videos) || 0;
    x.view += Number(c.views) || 0;
    x.like += Number(c.likes) || 0;
    x.comment += Number(c.comments) || 0;
  };
  for (const s of t.data) {
    const spu = String(s.spu || '').trim().toUpperCase();
    if (!spu || !laMaLoc(spu)) continue;
    for (const c of s.channels || []) {
      const { dv, bo } = teamCuaKenh(c.channel_id, c.channel);
      if (!dv) {
        if (!bo) cong(chuaRo, c.channel_id, { page: c.channel }, c);
        continue;
      }
      const k = `${dv}|${spu}`;
      cong(rows, k, { dv, spu_key: spu, ten_san_pham: s.name || '', kenh: [] }, c);
      themKenh(rows.get(k).kenh, c);
      cong(trang, c.channel_id, { dv, id: c.channel_id, page: c.channel }, c);
    }
  }
  const xep = (m) => [...m.values()].sort((a, b) => b.view - a.view);
  return { traffic: { ok: true, quet_luc: t.quet_luc, rows: [...rows.values()] }, trang: xep(trang), chuaRo: xep(chuaRo) };
}

async function loadTon(to) {
  const ngay = (
    await dbQuery('SELECT max(ngay)::text AS d FROM global.fact_ton_kho_moi_nhat WHERE ngay <= $1::date', [to])
  ).rows[0]?.d;
  if (!ngay) return { ngay: null, ngay_ctb: null, ton: [], ctb: [] };
  const [ton, ctb] = await Promise.all([
    dbQuery(
      `SELECT ${sqlDv('kho')} AS dv, spu_key, sum(inventory_qty)::float AS sl
       FROM global.fact_ton_kho_moi_nhat WHERE ngay = $1::date GROUP BY 1, 2`,
      [ngay]
    ),
    // POS chụp buổi sáng → bản hôm sau = cuối ngày cần xem; chưa có thì lấy bản trong ngày.
    dbQuery(
      `SELECT c.ngay::text AS ngay, ${sqlDv('c.kho')} AS dv, c.spu_key, sum(c.co_the_ban)::float AS sl
       FROM global.fact_co_the_ban c
       WHERE c.ngay = (SELECT max(ngay) FROM global.fact_co_the_ban WHERE ngay IN ($1::date, $1::date + 1))
       GROUP BY 1, 2, 3`,
      [ngay]
    ),
  ]);
  return { ngay, ngay_ctb: ctb.rows[0]?.ngay || null, ton: ton.rows, ctb: ctb.rows };
}

async function dvkdGlobal({ from, to, prevFrom, prevTo, spuLoc, laMaLoc, trafficRaw }) {
  const loc = spuLoc || null;
  const [ban, don, kenh, tonKho] = await Promise.all([
    dbQuery(
      `SELECT (x.ngay BETWEEN $1::date AND $2::date) AS nay, ${sqlDv('x.kho')} AS dv, x.spu_key, d.ten_san_pham,
              (${KHONG_TIEN} OR ${LA_DV}) AS la_phu,
              sum(x.so_luong)::float AS sl, sum(x.don_chot)::float AS don, sum(x.order_revenue_vnd)::float AS dt
       FROM ${SQL_DT_CHOT_GLOBAL} x
       LEFT JOIN global.dim_spu d ON d.spu_key = x.spu_key
       WHERE (x.ngay BETWEEN $1::date AND $2::date OR x.ngay BETWEEN $3::date AND $4::date)
         AND ($5::text IS NULL OR upper(x.spu_key) = $5)
       GROUP BY 1, 2, 3, 4, 5`,
      [from, to, prevFrom, prevTo, loc]
    ),
    dbQuery(
      `SELECT (o.ngay BETWEEN $1::date AND $2::date) AS nay, ${sqlDv('o.kho')} AS dv, count(*) FILTER (WHERE o.dem_don)::int AS don
       FROM global.fact_don_hang_moi_nhat o
       WHERE (o.ngay BETWEEN $1::date AND $2::date OR o.ngay BETWEEN $3::date AND $4::date)
         AND EXISTS (
           SELECT 1 FROM global.fact_don_hang_ct_moi_nhat x LEFT JOIN global.dim_spu d ON d.spu_key = x.spu_key
           WHERE x.order_id = o.order_id AND ($5::text IS NULL OR x.so_luong > 0) AND NOT ${LA_QUA} AND ($5::text IS NULL OR upper(x.spu_key) = $5))
       GROUP BY 1, 2`,
      [from, to, prevFrom, prevTo, loc]
    ),
    dbQuery(
      `WITH l AS (
         SELECT o.order_id, ${sqlDv('o.kho')} AS dv, coalesce(nullif(o.kenh,''),'Không rõ kênh') AS kenh, o.tien_goc AS tien, o.dem_don,
                ${LA_QUA} AS qua, ${KHONG_TIEN} AS khong_tien, ($5::text IS NULL OR upper(x.spu_key) = $5) AS trung,
                greatest(x.so_luong * coalesce(x.gia_niem_yet,0) - coalesce(x.tong_giam_dong,0), 0) AS gt
         FROM global.fact_don_hang_moi_nhat o
         JOIN global.fact_don_hang_ct_moi_nhat x ON x.order_id = o.order_id
         LEFT JOIN global.dim_spu d ON d.spu_key = x.spu_key
         WHERE o.ngay BETWEEN $1::date AND $2::date AND ($5::text IS NULL OR x.so_luong > 0)
           AND $3::date IS NOT NULL AND $4::date IS NOT NULL
       ), g AS (
         SELECT order_id, dv, kenh, tien, dem_don, sum(gt) AS tong, coalesce(sum(gt) FILTER (WHERE trung AND NOT khong_tien), 0) AS phan,
                bool_or(trung AND NOT qua) AS co
         FROM l GROUP BY 1, 2, 3, 4, 5
       )
       SELECT order_id, dv, kenh, dem_don, (CASE WHEN tong > 0 THEN tien * phan / tong ELSE 0 END)::float AS dt
       FROM g WHERE co`,
      [from, to, prevFrom, prevTo, loc]
    ),
    loadTon(to),
  ]);

  const units = DON_VI.map((dv) => {
    const tong = (nay, k) => ban.rows.filter((r) => r.dv === dv && r.nay === nay).reduce((s, r) => s + r[k], 0);
    const soDon = (nay) => don.rows.find((r) => r.dv === dv && r.nay === nay)?.don || 0;
    const dt = tong(true, 'dt');
    const dtPrev = tong(false, 'dt');
    const d = soDon(true);
    return {
      dv,
      ten: TEN[dv],
      don: d,
      dt,
      tb_don: d ? dt / d : null,
      don_prev: soDon(false),
      dt_prev: dtPrev,
      pct: dtPrev ? (dt - dtPrev) / dtPrev : null,
      sl: ban.rows.filter((r) => r.dv === dv && r.nay && !r.la_phu).reduce((s, r) => s + r.sl, 0),
    };
  });
  const spuBan = ban.rows
    .filter((r) => r.nay && r.dv && !r.la_phu && (r.sl > 0 || r.dt > 0))
    .map((r) => ({ dv: r.dv, spu_key: r.spu_key, ten_san_pham: r.ten_san_pham || '', don: r.don, sl: r.sl, dt: r.dt }))
    .sort((a, b) => b.dt - a.dt || b.sl - a.sl);

  const { traffic, trang, chuaRo } = gomTraffic(trafficRaw, laMaLoc);
  const dsSpu = [...new Set([...spuBan, ...traffic.rows].map((x) => x.spu_key).concat(spuLoc || []))];
  const [anh, ten] = await Promise.all([
    thongTinSpu(dsSpu).catch((e) => {
      console.error('[anh-spu]', e.message || e);
      return {};
    }),
    dbQuery(
      `SELECT d.spu_key, d.ten_san_pham, d.chung_loai,
              (SELECT count(DISTINCT c.sku)::int FROM global.fact_co_the_ban c
               WHERE c.spu_key = d.spu_key AND c.ngay = (SELECT max(ngay) FROM global.fact_co_the_ban)) AS ma_con
       FROM global.dim_spu d WHERE d.spu_key = ANY($1::text[])`,
      [dsSpu]
    ),
  ]);
  const dm = new Map(ten.rows.map((r) => [r.spu_key, r]));
  for (const r of traffic.rows) r.ten_san_pham = dm.get(r.spu_key)?.ten_san_pham || anh[r.spu_key]?.ten || r.ten_san_pham;

  // Tồn theo từng team, để chọn Nhật / Thái thì thấy đúng kho của team đó.
  const tonDv = Object.fromEntries(DON_VI.map((d) => [d, {}]));
  const co = new Set(dsSpu);
  for (const d of DON_VI) {
    for (const k of dsSpu) tonDv[d][k] = [tonKho.ngay ? 0 : null, tonKho.ngay_ctb ? 0 : null];
  }
  for (const [i, ds] of [tonKho.ton, tonKho.ctb].entries()) {
    for (const r of ds) if (r.dv && co.has(r.spu_key)) tonDv[r.dv][r.spu_key][i] += r.sl;
  }
  const cong = (k, i) => DON_VI.reduce((s, d) => (tonDv[d][k][i] == null ? null : s + tonDv[d][k][i]), 0);
  const spuInfo = Object.fromEntries(
    dsSpu.map((k) => {
      const g = dm.get(k);
      const loai = anh[k]?.loai || g?.chung_loai || '';
      return [
        k,
        { anh: anh[k]?.anh || null, ten: g?.ten_san_pham || anh[k]?.ten || '', loai, ma_con: g?.ma_con || null, ton: cong(k, 0), co_the_ban: cong(k, 1) },
      ];
    })
  );

  return {
    supported: true,
    from,
    to,
    prev_from: prevFrom,
    prev_to: prevTo,
    nhan_tong: 'Tổng Global',
    tong_dt: units.reduce((s, u) => s + u.dt, 0),
    tong_don: units.reduce((s, u) => s + u.don, 0),
    units,
    kenh: gomKenh(kenh.rows, trang, traffic.ok),
    trang_traffic: trang,
    kenh_chua_ro: chuaRo,
    traffic,
    spu_loc: spuLoc || null,
    spu_info: spuInfo,
    ton_dv: tonDv,
    ton_ngay: tonKho.ngay,
    co_the_ban_ngay: tonKho.ngay_ctb,
    spu_ban: spuBan,
  };
}

module.exports = { dvkdGlobal, teamCuaKenh, DON_VI, TEN };
