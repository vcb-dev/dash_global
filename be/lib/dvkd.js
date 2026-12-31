/**
 * Đơn vị kinh doanh: Việt Nam (file này), Global Nhật / Thái (dvkdGlobal.js).
 *
 * - Kênh / page thuộc đơn vị nào: donVi.js (danh sách kênh theo team của sheet Báo cáo doanh số chốt).
 * - Đơn có tag page → theo page. Không có tag page → theo kênh Sapo (TikTok Shop, Shopee, POS, web…).
 * - Doanh thu = DT chốt ở Tổng quan: bỏ đơn hủy / hoàn, hộp, phụ kiện, dịch vụ, bảo hành.
 * - Không hiện đồ da (ĐVKD 5) và Dịch vụ khách hàng (chỉ có đơn bảo hành).
 * - SPU đã bán: SL + DT (phân bổ tổng tiền đơn theo giá niêm yết × SL dòng), chỉ theo bộ lọc ngày.
 * - Phân khúc, SL 30 ngày: lùi từ ngày cuối kỳ, cùng quy tắc trang Sản phẩm & phân khúc. Phân khúc luôn gộp mọi kho; SL 30 ngày theo kho đang lọc.
 * - Bộ lọc kho, phân khúc, phân nhóm, mã cũ / mới áp cho cả trang, trừ traffic không chia theo kho. Lọc mã → tiền đơn chia theo phần của mã trong đơn.
 * - Đang về: PO còn thiếu, số chung cả Việt Nam. Mã đang về mà chưa bán, chưa có video vẫn hiện.
 *   Bỏ hộp, khăn lau, nước rửa bạc, dịch vụ, mã trung gian (như ô SL bán).
 */
const { dbQuery, currentSchema } = require('./db');
const { loadTraffic } = require('./traffic');
const { thongTinSpu } = require('./anhSpu');
const { sqlDimPkTaiNgayCte, sqlSumSlInPkWindow, sqlMetricBanOuterWhere } = require('./queries');
const { dvkdGlobal } = require('./dvkdGlobal');
const { chuanHoaTraffic, dongCanhBao, themKenh, CHU_NHAT_THAI } = require('./maTraffic');
const { maWin, locWin } = require('./maWin');
const { DON_VI_VN, soKenh, dvKenh, tenKenh, dvDon, gon } = require('./donVi');

const DON_VI = DON_VI_VN.map((x) => x.dv);

/** Kênh → đơn vị VN. dv = null: chưa có trong sheet hoặc trùng tên. bo: kênh của Global, Mỹ, đồ da. */
function teamCuaKenhVn(id, ten) {
  const ds = dvKenh(id, ten);
  if (!ds.length) return { dv: null, bo: CHU_NHAT_THAI.test(ten || '') };
  if (!ds.some((x) => DON_VI.includes(x))) return { dv: null, bo: true };
  return { dv: ds.length === 1 ? ds[0] : null };
}

const KENH_VIDEO = { facebook: 'Facebook', instagram: 'Instagram', tiktok: 'TikTok', youtube: 'Youtube' };

/** Traffic theo đơn vị × SPU, theo page và theo kênh, chỉ kênh của các đơn vị Việt Nam. */
async function trafficTheoDonVi(t) {
  if (!t.ok) return { ok: false, loi: t.loi, rows: [], trang: [], kenh: [], chua_co: [] };
  const acc = new Map();
  const trang = new Map();
  const kenh = new Map();
  const chuaCo = new Map();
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
    if (!spu) continue;
    for (const c of s.channels || []) {
      const ds = dvKenh(c.channel_id, tenKenh(c));
      // Kênh chưa có trong sheet: chữ Nhật / Thái là của Global, còn lại liệt kê ra để bổ sung.
      if (!ds.length && !CHU_NHAT_THAI.test(c.channel || '')) cong(chuaCo, c.channel_id, { page: c.channel }, c);
      if (ds.length !== 1 || !DON_VI.includes(ds[0])) continue;
      const dv = ds[0];
      const k = `${dv}|${spu}`;
      cong(acc, k, { dv, spu_key: spu, ten_san_pham: s.name || '', kenh: [] }, c);
      themKenh(acc.get(k).kenh, c);
      cong(trang, `${dv}|${gon(c.channel)}`, { dv, page: c.channel }, c);
      const nen = KENH_VIDEO[c.platform] || c.platform || 'Không rõ kênh';
      cong(kenh, `${dv}|${nen}`, { dv, kenh: nen }, c);
    }
  }
  const rows = [...acc.values()];
  if (rows.length) {
    const r = await dbQuery('SELECT spu_key, ten_san_pham FROM vietnam.dim_spu WHERE spu_key = ANY($1::text[])', [
      [...new Set(rows.map((x) => x.spu_key))],
    ]);
    const ten = new Map(r.rows.map((x) => [x.spu_key, x.ten_san_pham]));
    for (const x of rows) x.ten_san_pham = ten.get(x.spu_key) || x.ten_san_pham;
  }
  return { ok: true, quet_luc: t.quet_luc, rows, trang: [...trang.values()], kenh: [...kenh.values()], chua_co: [...chuaCo.values()].sort((a, b) => b.view - a.view) };
}

function prevMonthAlign(from, to) {
  const shift = (ymd) => {
    const [y, m, d] = ymd.split('-').map(Number);
    let yy = y;
    let mm = m - 1;
    if (mm < 1) {
      mm = 12;
      yy -= 1;
    }
    const last = new Date(Date.UTC(yy, mm, 0)).getUTCDate();
    return `${yy}-${String(mm).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
  };
  return { prevFrom: shift(from), prevTo: shift(to) };
}

const KENH_TEN = {
  tiktokshop: 'TikTok Shop',
  shopee: 'Shopee',
  pos: 'POS (cửa hàng)',
  web: 'Web',
  facebook: 'Facebook (không tag page)',
  'tiktok-for-business': 'TikTok Business (không tag page)',
  zalo: 'Zalo',
  'zalo-oa': 'Zalo OA',
  'bao-hanh': 'Bảo hành',
  admin: 'Admin',
  instagram: 'Instagram',
};

/** Kênh Sapo → kênh ở bảng Traffic theo kênh. TikTok Shop là sàn bán hàng nên để riêng với TikTok. */
const KENH_GOP = {
  facebook: 'Facebook',
  facebook_shopping: 'Facebook',
  instagram: 'Instagram',
  'tiktok-for-business': 'TikTok',
  'tiktok-personal': 'TikTok',
  tiktokshop: 'TikTok Shop',
  shopee: 'Shopee',
  pos: 'Cửa hàng (POS)',
  web: 'Website',
  zalo: 'Zalo',
  'zalo-oa': 'Zalo',
  'bao-hanh': 'Bảo hành',
  admin: 'Admin',
};

/** Đơn chốt trong kỳ, gồm cả đơn hủy / hoàn (huy = true: tính tiền, không tính số lượng bán). tien = tiền cả đơn, gồm hộp, dịch vụ, bảo hành (khớp Tổng quan). */
async function loadOrders(from, to, kho) {
  const r = await dbQuery(
    `SELECT o.order_name AS order_id, coalesce(o.tags,'') AS tags, coalesce(o.channel_key,'') AS kenh,
            m.tien_goc::float AS tien_goc, m.trang_thai_ten IN ('canceled','returned','part_returned') AS huy,
            m.tien_goc::float AS tien,
            m.dem_don AS dem
     FROM vietnam.fact_order o
     JOIN vietnam.fact_don_hang_moi_nhat m ON m.system_id = o.order_key::text -- mã đơn có thể trùng (HK124160)
     WHERE o.date_key BETWEEN $1::date AND $2::date AND ($3::text[] IS NULL OR m.kho = ANY($3))`,
    [from, to, kho]
  );
  return r.rows;
}

/** Dòng hàng bán (bỏ hộp/quà/DV/TG), kèm DT phân bổ từ tổng tiền đơn. */
async function loadLines(orderIds) {
  if (!orderIds.length) return [];
  const r = await dbQuery(
    `WITH l AS (
       SELECT ct.order_id, ct.spu_key, coalesce(ct.ten_san_pham,'') AS ten, ct.so_luong::float AS sl,
              (ct.so_luong * coalesce(ct.gia_niem_yet,0))::float AS gt,
              (
                upper(left(btrim(coalesce(ct.spu_key,'')),2)) IN ('HK','H0')
                OR coalesce(ct.ten_san_pham,'') ~* '^h[ộo]p([[:space:]]|$)'
                OR coalesce(ct.ten_san_pham,'') ~* 'kh[ăa]n[[:space:]]*lau|n[ưu][ớo]c[[:space:]]*r[ửu]a|b[oộ][[:space:]]*đo[[:space:]]*ni'
                OR coalesce(d.loai_ma,'') = 'Hộp/Phụ kiện'
              ) AS la_phu,
              (coalesce(d.phan_khuc,'') = 'Mã trung gian') AS la_tg,
              (
                upper(left(btrim(coalesce(ct.spu_key,'')),2)) NOT IN ('HK','H0')
                AND coalesce(ct.ten_san_pham,'') !~* '^h[ộo]p([[:space:]]|$)'
                AND coalesce(ct.ten_san_pham,'') !~* 'kh[ăa]n[[:space:]]*lau|n[ưu][ớo]c[[:space:]]*r[ửu]a|b[oộ][[:space:]]*đo[[:space:]]*ni'
                AND coalesce(d.phan_khuc,'') NOT IN ('Dịch vụ/Đặt hàng','Mã trung gian')
                AND coalesce(d.loai_ma,'') NOT IN ('Hộp/Phụ kiện','Khác/Dịch vụ')
              ) AS hang_ban
       FROM vietnam.fact_don_hang_ct_moi_nhat ct
       LEFT JOIN vietnam.dim_spu d ON d.spu_key = ct.spu_key
       WHERE ct.order_id = ANY($1::text[])
     )
     SELECT l.order_id, l.spu_key, l.ten, l.la_phu, l.la_tg, l.hang_ban, l.sl, l.gt,
            sum(l.gt) OVER (PARTITION BY l.order_id) AS gt_don
     FROM l`,
    [orderIds]
  );
  return r.rows;
}

/**
 * Tồn kho + có thể bán theo SPU ở cuối kỳ lọc (gộp mọi kho trừ kho loại trừ, hoặc kho đang lọc) — không chia theo đơn vị.
 * Tồn: cùng nguồn với trang Tồn kho. Có thể bán: bản chụp Sapo sáng hôm sau (= cuối ngày đó);
 * chưa có thì lấy bản chụp trong ngày; không có cả hai → null (không lấy tạm ngày khác).
 */
const loadNgayTon = (to) =>
  dbQuery('SELECT max(ngay)::text AS d FROM vietnam.fact_ton_kho_moi_nhat WHERE ngay <= $1::date', [to]).then((r) => r.rows[0]?.d || null);

async function loadTon(ngay, kho) {
  if (!ngay) return { ngay: null, ngay_ctb: null, ton: new Map(), ctb: new Map() };
  const [ton, ctb] = await Promise.all([
    dbQuery(
      'SELECT spu_key, sum(inventory_qty)::float AS sl FROM vietnam.fact_ton_kho_moi_nhat WHERE ngay = $1::date AND ($2::text[] IS NULL OR kho = ANY($2)) GROUP BY 1',
      [ngay, kho]
    ),
    dbQuery(
      `WITH s AS (
         SELECT max(snapshot_date) AS d FROM vietnam.fact_inventory
         WHERE snapshot_date IN ($1::date, $1::date + 1)
       )
       SELECT s.d::text AS ngay, x.spu_key, x.sl
       FROM s LEFT JOIN LATERAL (
         SELECT upper(split_part(trim(coalesce(nullif(v.spu,''), p.spu)), ' ', 1)) AS spu_key, sum(i.available)::float AS sl
         FROM vietnam.fact_inventory i
         JOIN vietnam.dim_location l ON l.location_key = i.location_key
         JOIN vietnam.dim_variant v ON v.variant_key = i.variant_key
         LEFT JOIN vietnam.dim_product p ON p.product_key = v.product_key
         WHERE i.snapshot_date = s.d AND i.available <> 0
           AND NOT EXISTS (SELECT 1 FROM vietnam.kho_loai_tru k WHERE k.kho = l.name)
           AND ($2::text[] IS NULL OR l.name = ANY($2))
         GROUP BY 1
       ) x ON true`,
      [ngay, kho]
    ),
  ]);
  return {
    ngay,
    ngay_ctb: ctb.rows[0]?.ngay || null,
    ton: new Map(ton.rows.map((r) => [r.spu_key, r.sl])),
    ctb: new Map(ctb.rows.map((r) => [r.spu_key, r.sl])),
  };
}

/** Danh mục mã kèm phân khúc, SL 30 ngày tính lùi từ `moc`, hàng đang về. */
async function loadPhanKhuc(moc, kho) {
  const [dm, ban, po] = await Promise.all([
    dbQuery(
      `WITH ${sqlDimPkTaiNgayCte('$1')}
       SELECT spu_key, ten_san_pham, phan_khuc, chung_loai, loai_ma, coalesce(nullif(btrim(ma_cu_moi),''),'Mã cũ') AS ma_cu_moi FROM dpk`,
      [moc]
    ),
    dbQuery(
      `SELECT f.spu_key, ${sqlSumSlInPkWindow('f.so_luong', 'f.ngay', '$1', 'd.ten_san_pham', 'f.kho')} AS sl
       FROM vietnam.fact_doanh_thu_moi_nhat f JOIN vietnam.dim_spu d ON d.spu_key = f.spu_key
       WHERE ${sqlMetricBanOuterWhere('f.ngay', '$1')} AND ($2::text[] IS NULL OR f.kho = ANY($2))
       GROUP BY 1`,
      [moc, kho]
    ),
    dbQuery(
      `SELECT spu_key, sum(so_luong_con_thieu)::float AS sl FROM vietnam.fact_po_moi_nhat
       WHERE coalesce(so_luong_con_thieu, 0) > 0 AND spu_key IS NOT NULL GROUP BY 1`
    ),
  ]);
  return {
    dm: new Map(dm.rows.map((r) => [r.spu_key, r])),
    ban: new Map(ban.rows.map((r) => [r.spu_key, r.sl])),
    po: new Map(po.rows.map((r) => [r.spu_key, r.sl])),
  };
}

const muc = (v) => (v && v !== 'All' ? String(v).split('|') : null);

/** Lọc theo mã: chỉ giữ đơn có mã đó, tiền = phần doanh thu phân bổ cho mã trong đơn. */
function locDonTheoSpu(orders, lines) {
  const phan = new Map();
  for (const l of lines) if (l.sl > 0) phan.set(l.order_id, (phan.get(l.order_id) || 0) + (l.gt_don > 0 ? l.gt / l.gt_don : 0));
  return orders.filter((o) => phan.has(o.order_id)).map((o) => ({ ...o, tien: o.tien_goc * phan.get(o.order_id) }));
}

function emptyUnit(dv) {
  return { dv, don: 0, dt: 0, don_prev: 0, dt_prev: 0, sl: 0 };
}

/** Số bán theo mã × đơn vị trong một khoảng ngày, trừ đơn hủy / hoàn, bỏ hộp, dịch vụ, mã trung gian (dùng cho mã win). */
async function loadBanTheoDv(from, to, kho) {
  const don = await loadOrders(from, to, kho);
  const dvCuaDon = new Map(
    don.filter((o) => !o.huy).map((o) => [o.order_id, dvDon(o.tags.split(',').map((x) => x.trim()).filter(Boolean), o.kenh).dv])
  );
  const ban = new Map();
  for (const l of await loadLines([...dvCuaDon.keys()])) {
    if (!l.hang_ban || !l.spu_key) continue;
    const ds = dvCuaDon.get(l.order_id);
    const dv = ds.length === 1 ? ds[0] : '';
    const k = `${l.spu_key}|${dv}`;
    if (!ban.has(k)) ban.set(k, { spu_key: l.spu_key, ten: l.ten, dv, sl: 0 });
    ban.get(k).sl += l.sl;
  }
  return [...ban.values()];
}

const classify = (o) => dvDon(o.tags.split(',').map((t) => t.trim()).filter(Boolean), o.kenh);
const trongVn = (ds) => ds.length === 1 && DON_VI.includes(ds[0]);

async function dvkd(q = {}) {
  const from = String(q.from || '').slice(0, 10);
  const to = String(q.to || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) {
    return { supported: true, error: 'Thiếu khoảng ngày' };
  }
  const spuLoc = q.spu && q.spu !== 'All' ? String(q.spu).trim().toUpperCase() : '';
  const laMaLoc = (k) => !spuLoc || String(k || '').trim().toUpperCase() === spuLoc;
  const { prevFrom, prevTo } = prevMonthAlign(from, to);
  if (currentSchema() === 'global') {
    const { traffic: trafficRaw, canhBao } = await loadTraffic(from, to).then(chuanHoaTraffic);
    const r = await dvkdGlobal({ from, to, prevFrom, prevTo, spuLoc, trafficRaw, q });
    return { ...r, ma_canh_bao: dongCanhBao(canhBao.filter((s) => laMaLoc(s.spu)), 'global') };
  }

  const kho = muc(q.kho);
  const ngayTonP = loadNgayTon(to);
  const tonP = ngayTonP.then((d) => loadTon(d, kho));
  const curP = loadOrders(from, to, kho);
  // Dòng hàng của các đơn thuộc đơn vị: đọc ngay khi có đơn, không đợi phân khúc và tồn.
  const linesP = curP.then((ds) => loadLines(ds.filter((o) => trongVn(classify(o).dv)).map((o) => o.order_id)));
  const winP = ngayTonP.then((d) => maWin(d || to, (a, b) => loadBanTheoDv(a, b, kho)));
  for (const p of [tonP, winP, linesP]) p.catch(() => {}); // lỗi được báo ở chỗ await bên dưới
  const [curAll, prevAll, { traffic: trafficRaw, canhBao }, tonKho, pk] = await Promise.all([
    curP,
    loadOrders(prevFrom, prevTo, kho),
    loadTraffic(from, to).then(chuanHoaTraffic),
    tonP,
    ngayTonP.then((d) => loadPhanKhuc(d || to, kho)),
  ]);
  const dk = [['phan_khuc', muc(q.phan_khuc)], ['chung_loai', muc(q.phan_nhom)], ['ma_cu_moi', muc(q.ma_cu_moi)]].filter(([, v]) => v);
  const quaLoc = (k) => laMaLoc(k) && dk.every(([c, v]) => v.includes(pk.dm.get(String(k || '').trim().toUpperCase())?.[c]));

  let cur = curAll;
  let prev = prevAll;
  if (spuLoc || dk.length) {
    const [lc, lp] = await Promise.all([curAll, prevAll].map((ds) => loadLines(ds.map((o) => o.order_id))));
    cur = locDonTheoSpu(curAll, lc.filter((l) => quaLoc(l.spu_key)));
    prev = locDonTheoSpu(prevAll, lp.filter((l) => quaLoc(l.spu_key)));
  }

  const units = Object.fromEntries(DON_VI.map((d) => [d, emptyUnit(d)]));
  const pages = new Map(); // dv|page → row
  const kenhDon = new Map(); // dv|kênh → { don, dt }, cùng các đơn với ô đơn vị
  const chuaGan = new Map(); // nhóm → { don, dt }
  const pageLa = new Map(); // page chưa có trong sheet → { don, dt }
  const orderDv = new Map(); // order_id → đơn vị
  let tongDt = 0;
  let tongDon = 0;

  for (const o of cur) {
    tongDt += o.tien;
    tongDon += o.dem ? 1 : 0;
    const { dv: ds, page, coTagPage } = classify(o);
    if (trongVn(ds)) {
      const dv = ds[0];
      units[dv].don += o.dem ? 1 : 0;
      units[dv].dt += o.tien;
      orderDv.set(o.order_id, dv);
      const ten = page || KENH_TEN[o.kenh] || o.kenh || '(không rõ page)';
      const kg = KENH_GOP[o.kenh] || o.kenh || 'Không rõ kênh';
      const kd = kenhDon.get(`${dv}|${kg}`) || { dv, kenh: kg, don: 0, dt: 0 };
      kd.don += o.dem ? 1 : 0;
      kd.dt += o.tien;
      kenhDon.set(`${dv}|${kg}`, kd);
      const key = `${dv}|${gon(ten)}`;
      if (!pages.has(key)) pages.set(key, { dv, page: ten, don: 0, dt: 0 });
      const p = pages.get(key);
      p.don += o.dem ? 1 : 0;
      p.dt += o.tien;
      continue;
    }
    let nhom;
    if (ds.length > 1) nhom = `Page trùng tên giữa nhiều đơn vị (${[...ds].sort().join(', ')})`;
    else if (ds.length) nhom = `Đơn vị khác (${ds[0]})`;
    else if (coTagPage) {
      nhom = 'Page chưa có trong sheet';
      if (page) {
        const x = pageLa.get(page) || { page, don: 0, dt: 0 };
        x.don += o.dem ? 1 : 0;
        x.dt += o.tien;
        pageLa.set(page, x);
      }
    } else nhom = KENH_TEN[o.kenh] || `Kênh ${o.kenh || 'không rõ'} (không tag page)`;
    const g = chuaGan.get(nhom) || { nhom, don: 0, dt: 0 };
    g.don += o.dem ? 1 : 0;
    g.dt += o.tien;
    chuaGan.set(nhom, g);
  }

  for (const o of prev) {
    const { dv: ds } = classify(o);
    if (trongVn(ds)) {
      units[ds[0]].don_prev += o.dem ? 1 : 0;
      units[ds[0]].dt_prev += o.tien;
    }
  }

  // SPU đã bán của từng đơn vị trong kỳ lọc
  const [lines, traffic] = await Promise.all([
    linesP, // có thể dư đơn khi đang lọc mã, bên dưới bỏ đơn không nằm trong orderDv
    trafficTheoDonVi({ ...trafficRaw, data: trafficRaw.data.filter((s) => quaLoc(s.spu)) }),
  ]);
  const tienDon = new Map(curAll.map((o) => [o.order_id, o.tien_goc]));
  const donHuy = new Set(curAll.filter((o) => o.huy).map((o) => o.order_id));
  const spuBan = new Map();
  for (const l of lines) {
    if (!quaLoc(l.spu_key)) continue;
    const dvL = orderDv.get(l.order_id);
    // Bỏ dịch vụ (đánh sáng, khắc chữ…); mã trung gian vẫn giữ.
    if (dvL && !l.la_phu && (l.hang_ban || l.la_tg) && l.spu_key) {
      const k = `${dvL}|${l.spu_key}`;
      if (!spuBan.has(k)) {
        spuBan.set(k, { dv: dvL, spu_key: l.spu_key, ten_san_pham: l.ten, don: new Set(), sl: 0, dt: 0 });
      }
      const b = spuBan.get(k);
      b.don.add(l.order_id);
      if (!donHuy.has(l.order_id)) b.sl += l.sl;
      b.dt += (l.gt_don > 0 ? l.gt / l.gt_don : 0) * (tienDon.get(l.order_id) || 0);
    }
    if (dvL && l.hang_ban && !donHuy.has(l.order_id)) units[dvL].sl += l.sl;
  }

  // Gắn traffic vào từng page; page có video mà chưa có đơn vẫn hiện.
  for (const p of pages.values()) Object.assign(p, traffic.ok ? { video: 0, view: 0 } : { video: null, view: null });
  for (const t of traffic.trang) {
    const key = `${t.dv}|${gon(t.page)}`;
    if (!pages.has(key)) pages.set(key, { dv: t.dv, page: t.page, don: 0, dt: 0 });
    Object.assign(pages.get(key), { video: t.video, view: t.view });
  }

  // API video chỉ có Facebook và Instagram → kênh khác để trống (null) cho đến khi có số.
  const kenh = [...kenhDon.values()].map((r) => {
    const n = traffic.ok && (r.kenh === 'Facebook' || r.kenh === 'Instagram') ? 0 : null;
    return { ...r, video: n, view: n, like: n, comment: n };
  });
  for (const { dv, kenh: ten, ...so } of traffic.kenh) {
    let r = kenh.find((x) => x.dv === dv && x.kenh === ten);
    if (!r) kenh.push((r = { dv, kenh: ten, don: 0, dt: 0 }));
    Object.assign(r, so);
  }

  const unitRows = DON_VI_VN.map(({ dv: d, ten }) => {
    const u = units[d];
    return {
      dv: d,
      ten,
      don: u.don,
      dt: u.dt,
      tb_don: u.don ? u.dt / u.don : null,
      don_prev: u.don_prev,
      dt_prev: u.dt_prev,
      pct: u.dt_prev ? (u.dt - u.dt_prev) / u.dt_prev : null,
      sl: u.sl,
    };
  });

  const spuPo = [...pk.po.keys()].filter((k) => quaLoc(k) && pk.dm.get(k)?.loai_ma !== 'Hộp/Phụ kiện');
  const win = locWin(await winP, quaLoc);
  const dsSpu = [...new Set([...spuBan.values(), ...traffic.rows].map((x) => x.spu_key).concat(spuPo, win.ma, spuLoc && quaLoc(spuLoc) ? spuLoc : []))];
  const spuInfo = await thongTinSpu(dsSpu).catch((e) => {
    console.error('[anh-spu]', e.message || e);
    return {};
  });

  for (const k of dsSpu) {
    spuInfo[k] = {
      ...spuInfo[k],
      ten: spuInfo[k]?.ten || pk.dm.get(k)?.ten_san_pham || '',
      ton: tonKho.ngay ? tonKho.ton.get(k) || 0 : null,
      co_the_ban: tonKho.ngay_ctb ? tonKho.ctb.get(k) || 0 : null,
      sl_30: pk.ban.get(k) || 0,
      phan_khuc: pk.dm.get(k)?.phan_khuc || '',
      dang_ve: pk.po.get(k) || 0,
    };
  }

  return {
    supported: true,
    from,
    to,
    prev_from: prevFrom,
    prev_to: prevTo,
    tong_dt: tongDt,
    tong_don: tongDon,
    units: unitRows,
    pages: [...pages.values()].sort((a, b) => b.dt - a.dt || (b.view || 0) - (a.view || 0)),
    kenh,
    chua_gan: [...chuaGan.values()].filter((g) => g.dt > 0).sort((a, b) => b.dt - a.dt),
    page_chua_co: [...pageLa.values()].sort((a, b) => b.dt - a.dt),
    traffic,
    ma_win: win,
    ma_canh_bao: dongCanhBao(canhBao.filter((s) => laMaLoc(s.spu)), 'vietnam'),
    spu_loc: spuLoc || null,
    spu_po: spuPo,
    spu_info: spuInfo,
    ton_ngay: tonKho.ngay,
    co_the_ban_ngay: tonKho.ngay_ctb,
    spu_ban: [...spuBan.values()]
      .map((b) => ({ ...b, don: b.don.size }))
      .filter((b) => b.sl > 0 || b.dt > 0)
      .sort((a, b) => b.dt - a.dt || b.sl - a.sl),
    so_kenh: soKenh,
  };
}

module.exports = { dvkd, teamCuaKenhVn };
