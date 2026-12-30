/**
 * Dự kiến nhập hàng (chỉ Việt Nam) — dựng lại tab "Ke_hoach_nhap" của sheet KH ĐẶT HÀNG.
 *
 * Chỉ ĐỌC dữ liệu Sapo đã có trong schema vietnam (không tạo/sửa bảng):
 *  - Bán 7/15/30 ngày: fact_order_line + fact_order (bỏ đơn hủy), trừ hàng trả lại.
 *  - Hàng trả lại: phiếu trả đã nạp mỗi lần kéo dữ liệu (scripts/nap_don_tra.js, phần «mon»); chưa có thì gọi Sapo /order_returns,
 *    không gọi được nữa mới ước từ fact_order.ngay_hoan (thiếu nhiều phiếu).
 *  - Tồn kho: fact_inventory snapshot mới nhất, cộng 6 chi nhánh như Tham_so (tồn âm = 0).
 *  - Đang về + ETA: fact_po_moi_nhat (Đã đặt hàng / Nhận một phần, cột còn thiếu).
 *  - PO nháp: cùng file PO, trạng thái Nháp — chỉ hiện, không trừ vào cần đặt.
 *  - Đơn khách chưa có tồn (sheet nhập tay ở tab Don_dat): lấy phần «Có thể bán» bị âm trên Sapo.
 *
 * Công thức (riêng cần đặt đổi theo yêu cầu 30/12/2026, không còn giống sheet):
 *  - Mã gốc: SKU dạng ^[A-Z]\d{4}-\d{2} → 5 ký tự đầu ("Chuẩn"); còn lại mỗi SKU là một mã gốc ("Ngoài QƯ").
 *  - Nhóm bán theo bán 30 ngày mã gốc; ISR = tồn / bán 30 ngày.
 *  - Tốc độ = 20%·b7/7 + 40%·b15/15 + 40%·b30/30; Dự báo = tốc độ × thời gian SX × mùa vụ.
 *  - SKU: dự báo SKU = tỷ trọng bán 30 ngày × dự báo mã gốc; cần đặt = ROUNDUP(dự báo − đang về − tồn), tối thiểu 0.
 *  - Tên có (DN), (BHDB), (Dừng nhập): sắp cắt mã nên không đặt; số bán vẫn tính vào tổng của mã gốc.
 *  - Mã gốc «tồn nhiều» không đặt (tham số bo_ton_nhieu).
 *  - MOQ: dòng có size (N, K, L) ≥ 15/SKU; dòng khác ≥ 30/mã gốc (phần thiếu dồn vào SKU cần nhiều nhất).
 */
const fs = require('fs');
const path = require('path');
const { dbQuery, currentSchema } = require('./db');
const { duongDan } = require('./tepDuLieu');

const THAM_SO = {
  thoi_gian_sx: 30,
  w7: 0.2,
  w15: 0.4,
  w30: 0.4,
  mua_vu: 1,
  ban_chay_tu: 60,
  ban_thuong_tu: 20,
  ban_cham_tu: 1,
  bc_ton_it_duoi: 1,
  bc_ton_nhieu_tu: 2,
  bt_ton_it_duoi: 1,
  bt_ton_nhieu_tren: 1.5,
  bcham_ton_nhieu_tren: 1,
  moq_size: 15,
  moq_khac: 30,
  dong_size: ['N', 'K', 'L'],
  dot_bien_x: 2,
  dot_bien_tu_b30: 10,
  chi_nhanh: [
    'Kho trung tâm (SSC)',
    'STORE Cũ',
    'Trung tâm VAT (Mới)',
    'STORE VAT',
    'TMDT VAT (Mới)',
    'Kho Website VAT (Mới)',
  ],
  loai_tru_sku: ['HANGBAOHANH'],
  loai_tru_prefix: ['MATRUNGGIAN'], // mã trung gian — không phải hàng nhập
  // Loại theo tên SP: vật tư / bao bì / dịch vụ — không phải hàng số lượng trang sức.
  loai_tru_ten: ['nước rửa', 'khăn', 'hộp', 'túi', 'đo ni', 'giấy đảm bảo', 'dịch vụ', 'đánh sáng', 'nút bông tai'],
  po_trang_thai: ['Đã đặt hàng', 'Nhận một phần'],
  po_nhap: ['Nháp / Chờ duyệt', 'Nháp'],
  bo_ton_nhieu: true, // mã gốc tồn nhiều thì không đặt thêm
};

const UU_TIEN = {
  'Bán chạy tồn ít': 1,
  'Bán chạy tồn tốt': 2,
  'Bán chạy tồn nhiều': 3,
  'Bán thường tồn ít': 4,
  'Bán thường tồn tốt': 5,
  'Bán thường tồn nhiều': 6,
};

/** Mã sắp cắt: tên có (DN), (BHDB), (Dừng nhập). */
const SAP_CAT = /\(\s*(DN|BHDB|Dừng\s+nhập)\s*\)/i;

const ymd = (d) => d.toISOString().slice(0, 10);
function addDays(ymdStr, n) {
  const d = new Date(`${ymdStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return ymd(d);
}
const ceilQty = (x) => Math.max(0, Math.ceil(x - 1e-9));

function maGoc(sku) {
  // Chuẩn: B0049-50-S-WH (chữ + 4 số + '-' + 2 số). Mã chế tác D0001-C020, phụ kiện H002… = Ngoài QƯ.
  return /^[A-Z]\d{4}-\d{2}(-|$)/.test(sku) ? { ma: sku.slice(0, 5), loai: 'Chuẩn' } : { ma: sku, loai: 'Ngoài QƯ' };
}

/* ---------- Sapo: hàng trả lại (order_returns) ---------- */
function readEnvFile(p) {
  const out = {};
  try {
    for (const l of fs.readFileSync(p, 'utf8').split(/\r?\n/)) {
      const m = l.match(/^\s*([^#=]+)=(.*)$/);
      if (m) out[m[1].trim()] = m[2].trim();
    }
  } catch {
    /* không có file */
  }
  return out;
}

function sapoCreds() {
  let env = process.env;
  if (!(env.SAPO_STORE_URL && env.SAPO_API_KEY && env.SAPO_API_SECRET)) {
    // Local: dùng chung file .env của project Việt Nam (như scripts/sapo_util.js).
    for (const up of [3, 4]) {
      const f = readEnvFile(path.join(__dirname, ...Array(up).fill('..'), 'Việt Nam', '.env'));
      if (f.SAPO_STORE_URL && f.SAPO_API_KEY && f.SAPO_API_SECRET) {
        env = f;
        break;
      }
    }
  }
  if (!(env.SAPO_STORE_URL && env.SAPO_API_KEY && env.SAPO_API_SECRET)) return null;
  return {
    base: env.SAPO_STORE_URL.replace(/\/+$/, '') + '/admin',
    auth: 'Basic ' + Buffer.from(`${env.SAPO_API_KEY}:${env.SAPO_API_SECRET}`).toString('base64'),
  };
}

/** Gọi Sapo (chỉ GET): bị giới hạn lượt gọi (429), lỗi máy chủ hoặc quá giờ thì chờ rồi gọi lại, tối đa 4 lần. */
async function sapoFetch(url, auth) {
  for (let lan = 1; ; lan++) {
    let res = null;
    let loi = null;
    try {
      res = await fetch(url, { headers: { Authorization: auth }, signal: AbortSignal.timeout(10000) });
    } catch (e) {
      loi = e;
    }
    if (res && res.status !== 429 && res.status < 500) return res;
    if (lan >= 4) {
      if (loi) throw loi;
      return res;
    }
    if (res) await res.arrayBuffer().catch(() => {});
    const cho = Number(res?.headers.get('retry-after')) || lan;
    await new Promise((r) => setTimeout(r, Math.min(cho, 5) * 1000));
  }
}

const RETURNS_TTL = 30 * 60 * 1000;
let returnsCache = null; // { key, at, rows: [{ ngay, sku, qty }] }

async function sapoReturns(fromYmd, toYmd) {
  const key = `${fromYmd}|${toYmd}`;
  if (returnsCache && returnsCache.key === key && Date.now() - returnsCache.at < RETURNS_TTL) {
    return returnsCache.rows;
  }
  const c = sapoCreds();
  if (!c) return null;
  // Ngày VN → UTC
  const minIso = `${addDays(fromYmd, -1)}T17:00:00Z`;
  const maxIso = `${toYmd}T17:00:00Z`;
  const rows = [];
  for (let page = 1; page <= 40; page++) {
    const u = `${c.base}/order_returns.json?limit=250&page=${page}&created_on_min=${minIso}&created_on_max=${maxIso}`;
    const res = await sapoFetch(u, c.auth);
    if (!res.ok) throw new Error(`Sapo order_returns ${res.status}`);
    const list = (await res.json()).order_returns || [];
    for (const r of list) {
      if (String(r.status || '').startsWith('cancel')) continue;
      const ngay = new Date(new Date(r.created_on).getTime() + 7 * 3600e3).toISOString().slice(0, 10);
      for (const li of r.line_items || []) {
        const sku = String(li.sku || '').trim().toUpperCase();
        const qty = Number(li.quantity) || 0;
        if (sku && qty) rows.push({ ngay, sku, qty });
      }
    }
    if (list.length < 250) break;
  }
  returnsCache = { key, at: Date.now(), rows };
  return rows;
}

/** Hàng trả đã nạp sẵn: [{ ngay, sku, qty }] theo ngày tạo phiếu; file chưa có phần «mon» thì null. */
let tepTra = null; // { mtime, mon, dong }
function napSanReturns(fromYmd, toYmd) {
  const f = duongDan('don_tra');
  let mtime;
  try {
    mtime = fs.statSync(f).mtimeMs;
    if (!tepTra || tepTra.mtime !== mtime) {
      const j = JSON.parse(fs.readFileSync(f, 'utf8'));
      const dong = new Map(); // mã dòng hàng trên đơn → số đã trả
      for (const [, , ds] of j.phieu || []) for (const [l, sl] of ds || []) dong.set(String(l), (dong.get(String(l)) || 0) + sl);
      tepTra = { mtime, mon: j.mon || null, dong };
    }
  } catch {
    return null;
  }
  if (!tepTra.mon?.length) return null;
  return tepTra.mon.filter((x) => x[0] >= fromYmd && x[0] <= toYmd).map(([ngay, sku, qty]) => ({ ngay, sku, qty }));
}

async function dbReturns(fromYmd, toYmd) {
  const r = await dbQuery(
    `SELECT coalesce(o.ngay_hoan, o.ngay_hoan_1p)::text AS ngay, upper(trim(ol.sku)) AS sku, sum(ol.quantity)::float AS qty
       FROM vietnam.fact_order o
       JOIN vietnam.fact_order_line ol ON ol.order_key = o.order_key
      WHERE coalesce(o.ngay_hoan, o.ngay_hoan_1p) BETWEEN $1::date AND $2::date
      GROUP BY 1, 2`,
    [fromYmd, toYmd]
  );
  return r.rows;
}

/* ---------- Tính kế hoạch ---------- */
async function duKienNhap(q = {}) {
  if (currentSchema() !== 'vietnam') {
    return { supported: false, message: 'Dự kiến nhập hàng chỉ có cho Việt Nam.' };
  }
  const T = THAM_SO;

  const endRes = await dbQuery(
    `SELECT max((ordered_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date)::text AS d FROM vietnam.fact_order_line`
  );
  const denMax = endRes.rows[0]?.d;
  // Mốc tính = ngày cuối của bộ lọc (không vượt ngày có đơn mới nhất); không lọc → hôm nay / ngày có đơn mới nhất.
  const loc = /^\d{4}-\d{2}-\d{2}$/.test(String(q.to || '')) ? String(q.to) : null;
  const den = loc && denMax && loc < denMax ? loc : denMax;
  if (!den) return { supported: true, rows: [], summary: { tong_sl_dat: 0, so_sku: 0 } };
  const tu30 = addDays(den, -29);
  const tu15 = addDays(den, -14);
  const tu7 = addDays(den, -6);

  const chiNhanh = T.chi_nhanh.map((s) => s.toLowerCase());
  const [salesRes, invRes, poRes, nameRes, returnsRows, giamRes] = await Promise.all([
    dbQuery(
      `SELECT upper(trim(ol.sku)) AS sku,
              max(ol.title) AS title,
              coalesce(sum(ol.quantity) FILTER (WHERE d >= $3::date), 0)::float AS b7,
              coalesce(sum(ol.quantity) FILTER (WHERE d >= $2::date), 0)::float AS b15,
              coalesce(sum(ol.quantity), 0)::float AS b30
         FROM (SELECT ol.*, (ol.ordered_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS d
                 FROM vietnam.fact_order_line ol) ol
         JOIN vietnam.fact_order o ON o.order_key = ol.order_key
        WHERE ol.d BETWEEN $1::date AND $4::date
          AND o.cancelled_at IS NULL
          AND coalesce(trim(ol.sku), '') <> ''
        GROUP BY 1`,
      [tu30, tu15, tu7, den]
    ),
    // Tồn theo ngày mốc: view tồn từng ngày (cùng nguồn ô Tồn ở Tổng quan), ngày gần nhất ≤ mốc.
    // «Có thể bán» chỉ Sapo hiện tại có → lấy snapshot fact_inventory mới nhất.
    dbQuery(
      `WITH d AS (SELECT max(ngay) AS d FROM vietnam.fact_ton_kho_moi_nhat WHERE ngay <= $2::date),
            t AS (
              SELECT upper(trim(t.sku)) AS sku,
                     sum(greatest(t.inventory_qty, 0))::float AS ton,
                     sum(CASE WHEN t.inventory_qty > 0 THEN t.inventory_value ELSE 0 END)::float AS gt_ton,
                     max(d.d)::text AS snapshot
                FROM vietnam.fact_ton_kho_moi_nhat t
                JOIN d ON t.ngay = d.d
               WHERE lower(trim(t.kho)) = ANY($1::text[])
                 AND coalesce(trim(t.sku), '') <> ''
               GROUP BY 1),
            s AS (SELECT max(snapshot_date) AS d FROM vietnam.fact_inventory),
            a AS (
              SELECT upper(trim(coalesce(nullif(trim(i.sku), ''), v.sku))) AS sku,
                     sum(coalesce(i.available, 0))::float AS co_the_ban
                FROM vietnam.fact_inventory i
                JOIN s ON i.snapshot_date = s.d
                JOIN vietnam.dim_location l ON l.location_key = i.location_key
                LEFT JOIN vietnam.dim_variant v ON v.variant_key = i.variant_key
               WHERE lower(trim(l.name)) = ANY($1::text[])
                 AND coalesce(nullif(trim(i.sku), ''), trim(v.sku), '') <> ''
               GROUP BY 1)
       SELECT coalesce(t.sku, a.sku) AS sku,
              coalesce(t.ton, 0)::float AS ton,
              coalesce(a.co_the_ban, 0)::float AS co_the_ban,
              coalesce(t.gt_ton, 0)::float AS gt_ton,
              (SELECT d::text FROM d) AS snapshot,
              (SELECT d::text FROM s) AS snapshot_co_the_ban
         FROM t FULL JOIN a ON a.sku = t.sku`,
      [chiNhanh, den]
    ),
    dbQuery(
      `SELECT upper(trim(sku)) AS sku,
              max(ten_san_pham) AS ten,
              coalesce(sum(so_luong_con_thieu) FILTER (WHERE trang_thai = ANY($1::text[])), 0)::float AS dang_ve,
              coalesce(sum(so_luong_con_thieu) FILTER (WHERE trang_thai = ANY($2::text[])), 0)::float AS po_nhap,
              min(han_giao) FILTER (WHERE so_luong_con_thieu > 0 AND trang_thai = ANY($1::text[]))::text AS eta,
              max(lan_tai)::text AS lan_tai
         FROM vietnam.fact_po_moi_nhat
        WHERE trang_thai = ANY($1::text[] || $2::text[])
          AND coalesce(trim(sku), '') <> ''
        GROUP BY 1`,
      [T.po_trang_thai, T.po_nhap]
    ),
    dbQuery(
      `SELECT DISTINCT ON (upper(trim(v.sku))) upper(trim(v.sku)) AS sku, p.name
         FROM vietnam.dim_variant v
         LEFT JOIN vietnam.dim_product p ON p.product_key = v.product_key
        WHERE coalesce(trim(v.sku), '') <> ''
        ORDER BY upper(trim(v.sku)), v.updated_at DESC NULLS LAST`
    ),
    (async () => {
      const sanCo = napSanReturns(tu30, den);
      if (sanCo) return { src: 'nap_san', rows: sanCo };
      let lyDo = 'thiếu SAPO_STORE_URL / SAPO_API_KEY / SAPO_API_SECRET';
      try {
        const r = await sapoReturns(tu30, den);
        if (r) return { src: 'sapo_api', rows: r };
      } catch (e) {
        lyDo = String(e?.message || e);
        console.warn('[du-kien-nhap] Sapo order_returns lỗi, dùng DB:', lyDo);
      }
      return { src: 'db', lyDo, rows: await dbReturns(tu30, den) };
    })(),
    // Dòng hàng Sapo đã tự giảm số lượng (khách trả hoặc sửa đơn).
    dbQuery(
      `SELECT ol.line_id::text AS l, upper(trim(ol.sku)) AS sku, (ol.ordered_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date::text AS ngay,
              (ol.quantity_goc - ol.quantity)::float AS giam
         FROM vietnam.fact_order_line ol
         JOIN vietnam.fact_order o ON o.order_key = ol.order_key
        WHERE (ol.ordered_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date BETWEEN $1::date AND $2::date
          AND o.cancelled_at IS NULL AND ol.quantity_goc > ol.quantity`,
      [tu30, den]
    ),
  ]);

  const loaiTru = new Set(T.loai_tru_sku.map((s) => s.toUpperCase()));
  const sku = new Map();
  const get = (k) => {
    if (!sku.has(k)) {
      sku.set(k, { sku: k, ten: '', b7: 0, b15: 0, b30: 0, tra7: 0, tra15: 0, tra30: 0, ton: 0, co_the_ban: 0, gt_ton: 0, dang_ve: 0, po_nhap: 0, eta: null, don_khach: 0 });
    }
    return sku.get(k);
  };
  for (const r of salesRes.rows) {
    const x = get(r.sku);
    x.b7 = r.b7;
    x.b15 = r.b15;
    x.b30 = r.b30;
    if (!x.ten) x.ten = r.title || '';
  }
  // Món trả mà Sapo đã giảm sẵn trên đơn: cộng lại, vì phiếu trả ở dưới sẽ trừ — không thì trừ 2 lần.
  if (returnsRows.src === 'nap_san') {
    for (const r of giamRes.rows) {
      const x = sku.get(r.sku);
      const n = Math.min(r.giam, tepTra.dong.get(r.l) || 0);
      if (!x || !n) continue;
      x.b30 += n;
      if (r.ngay >= tu15) x.b15 += n;
      if (r.ngay >= tu7) x.b7 += n;
    }
  }
  for (const r of returnsRows.rows) {
    if (!sku.has(r.sku)) continue;
    const x = sku.get(r.sku);
    const q = Number(r.qty) || 0;
    x.tra30 += q;
    if (r.ngay >= tu15) x.tra15 += q;
    if (r.ngay >= tu7) x.tra7 += q;
  }
  for (const r of invRes.rows) {
    const x = get(r.sku);
    x.ton = r.ton;
    x.co_the_ban = r.co_the_ban;
    x.don_khach = Math.max(0, -r.co_the_ban);
    x.gt_ton = r.gt_ton;
  }
  for (const r of poRes.rows) {
    const x = get(r.sku);
    x.dang_ve = r.dang_ve;
    x.po_nhap = r.po_nhap;
    x.eta = r.eta;
    if (!x.ten) x.ten = r.ten || '';
  }
  const tenBySku = new Map(nameRes.rows.map((r) => [r.sku, r.name]));

  // Gom mã gốc
  const goc = new Map();
  for (const x of sku.values()) {
    const ten = tenBySku.get(x.sku) || x.ten || '';
    const tenLow = ten.toLowerCase();
    if (
      loaiTru.has(x.sku) ||
      T.loai_tru_prefix.some((p) => x.sku.startsWith(p)) ||
      T.loai_tru_ten.some((kw) => tenLow.includes(kw))
    )
      continue;
    // Số lượng thực = bán − trả (âm tính bằng 0)
    x.b7 = Math.max(0, x.b7 - x.tra7);
    x.b15 = Math.max(0, x.b15 - x.tra15);
    x.b30 = Math.max(0, x.b30 - x.tra30);
    x.ten = ten;
    const { ma, loai } = maGoc(x.sku);
    x.ma_goc = ma;
    x.loai_ma = loai;
    if (!goc.has(ma)) goc.set(ma, { ma_goc: ma, loai_ma: loai, skus: [], b7: 0, b15: 0, b30: 0, ton: 0, gt_ton: 0, dang_ve: 0, po_nhap: 0, don_khach: 0 });
    const g = goc.get(ma);
    g.skus.push(x);
    for (const k of ['b7', 'b15', 'b30', 'ton', 'gt_ton', 'dang_ve', 'po_nhap', 'don_khach']) g[k] += x[k];
  }

  const rows = [];
  const tongHopGoc = [];
  for (const g of goc.values()) {
    const nhom =
      g.b30 >= T.ban_chay_tu
        ? 'Bán chạy'
        : g.b30 >= T.ban_thuong_tu
          ? 'Bán thường'
          : g.b30 >= T.ban_cham_tu
            ? 'Bán chậm'
            : g.ton > 0
              ? 'Tồn xấu'
              : 'Không bán, không tồn';
    const isr = g.b30 > 0 ? g.ton / g.b30 : null;
    let phanLoai = nhom;
    if (nhom === 'Bán chạy') {
      phanLoai = isr < T.bc_ton_it_duoi ? 'Bán chạy tồn ít' : isr >= T.bc_ton_nhieu_tu ? 'Bán chạy tồn nhiều' : 'Bán chạy tồn tốt';
    } else if (nhom === 'Bán thường') {
      phanLoai = isr < T.bt_ton_it_duoi ? 'Bán thường tồn ít' : isr > T.bt_ton_nhieu_tren ? 'Bán thường tồn nhiều' : 'Bán thường tồn tốt';
    } else if (nhom === 'Bán chậm') {
      phanLoai = isr > T.bcham_ton_nhieu_tren ? 'Bán chậm tồn nhiều' : 'Bán chậm tồn tốt';
    }
    const uuTien = UU_TIEN[phanLoai] || 9;
    const tocDo = (T.w7 * g.b7) / 7 + (T.w15 * g.b15) / 15 + (T.w30 * g.b30) / 30;
    const duBao = tocDo * T.thoi_gian_sx * T.mua_vu;
    const dotBien = g.b30 >= T.dot_bien_tu_b30 && g.b7 / 7 >= T.dot_bien_x * (g.b30 / 30);
    const canhBao = dotBien ? 'Bán đột biến 7 ngày' : '';
    const coSize = g.loai_ma === 'Chuẩn' && T.dong_size.includes(g.ma_goc[0]);
    const tenGoc = (g.skus.find((s) => s.ten) || {}).ten || '';

    const khongDat = (nhom !== 'Bán chạy' && nhom !== 'Bán thường') || (T.bo_ton_nhieu && phanLoai.endsWith('tồn nhiều'));

    // Chia xuống SKU
    for (const x of g.skus) {
      const tyTrong = g.b30 > 0 ? x.b30 / g.b30 : 0;
      x.ty_trong = tyTrong;
      x.du_bao = tyTrong * duBao;
      x.can_dat = khongDat || SAP_CAT.test(x.ten.normalize('NFC')) ? 0 : ceilQty(x.du_bao - x.dang_ve - x.ton);
      x.sl_dat = x.can_dat;
    }
    // MOQ
    if (coSize) {
      for (const x of g.skus) if (x.can_dat > 0) x.sl_dat = Math.max(x.can_dat, T.moq_size);
    } else {
      const tong = g.skus.reduce((s, x) => s + x.can_dat, 0);
      if (tong > 0 && tong < T.moq_khac) {
        const top = g.skus.reduce((a, b) => (b.can_dat > a.can_dat ? b : a));
        top.sl_dat += T.moq_khac - tong;
      }
    }
    const canDatGoc = g.skus.reduce((s, x) => s + x.can_dat, 0);
    const slDatGoc = g.skus.reduce((s, x) => s + x.sl_dat, 0);
    tongHopGoc.push({
      ma_goc: g.ma_goc,
      ten: tenGoc,
      loai_ma: g.loai_ma,
      nhom,
      phan_loai: phanLoai,
      isr,
      b7: g.b7,
      b15: g.b15,
      b30: g.b30,
      ton: g.ton,
      gt_ton: g.gt_ton,
      dang_ve: g.dang_ve,
      toc_do: tocDo,
      du_bao: duBao,
      can_dat: canDatGoc,
      sl_dat: slDatGoc,
      uu_tien: uuTien,
      canh_bao: canhBao,
    });

    for (const x of g.skus) {
      if (x.sl_dat <= 0) continue;
      const ghiChu = [];
      if (x.sl_dat > x.can_dat) ghiChu.push('Nâng theo MOQ.');
      rows.push({
        sku: x.sku,
        ten: x.ten,
        ma_goc: g.ma_goc,
        phan_loai: phanLoai,
        isr_goc: isr,
        ton: x.ton,
        co_the_ban: x.co_the_ban,
        dang_ve: x.dang_ve,
        b30: x.b30,
        du_bao: x.du_bao,
        can_dat: x.can_dat,
        sl_dat: x.sl_dat,
        eta: x.eta,
        // Số trung gian để FE giải thích cách tính (tooltip)
        b7: x.b7,
        b15: x.b15,
        don_khach: x.don_khach,
        po_nhap: x.po_nhap,
        ty_trong: x.ty_trong,
        nhom,
        goc_b7: g.b7,
        goc_b15: g.b15,
        goc_b30: g.b30,
        goc_ton: g.ton,
        goc_dang_ve: g.dang_ve,
        goc_toc_do: tocDo,
        goc_du_bao: duBao,
        goc_can_dat_sku: g.skus.reduce((t, k) => t + k.can_dat, 0),
        moq_loai: coSize ? 'size' : 'khac',
        ghi_chu: ghiChu.join(' '),
        canh_bao: canhBao,
        uu_tien: uuTien,
      });
    }
  }

  rows.sort((a, b) => a.uu_tien - b.uu_tien || b.sl_dat - a.sl_dat || a.sku.localeCompare(b.sku));
  rows.forEach((r, i) => {
    r.stt = i + 1;
  });

  const theoPhanLoai = {};
  for (const r of rows) {
    const k = r.phan_loai;
    theoPhanLoai[k] = theoPhanLoai[k] || { phan_loai: k, so_sku: 0, sl_dat: 0 };
    theoPhanLoai[k].so_sku += 1;
    theoPhanLoai[k].sl_dat += r.sl_dat;
  }
  const phanLoaiGoc = {};
  for (const g of tongHopGoc) phanLoaiGoc[g.phan_loai] = (phanLoaiGoc[g.phan_loai] || 0) + 1;

  return {
    supported: true,
    ngay_ban_den: den,
    ky_ban: { tu7, tu15, tu30, den },
    ton_snapshot: invRes.rows[0]?.snapshot || null,
    co_the_ban_snapshot: invRes.rows[0]?.snapshot_co_the_ban || null,
    ngay_moc: den,
    ngay_moc_theo_loc: Boolean(loc && loc < denMax),
    po_lan_tai: poRes.rows.reduce((m, r) => (r.lan_tai > m ? r.lan_tai : m), '') || null,
    nguon_hang_tra: returnsRows.src,
    nguon_hang_tra_ly_do: returnsRows.lyDo || null,
    tham_so: T,
    summary: {
      tong_sl_dat: rows.reduce((s, r) => s + r.sl_dat, 0),
      so_sku: rows.length,
      so_ma_goc: new Set(rows.map((r) => r.ma_goc)).size,
      don_khach: rows.reduce((s, r) => s + r.don_khach, 0),
      dang_ve: tongHopGoc.reduce((s, g) => s + g.dang_ve, 0),
      ton: tongHopGoc.reduce((s, g) => s + g.ton, 0),
      b30: tongHopGoc.reduce((s, g) => s + g.b30, 0),
      dot_bien: tongHopGoc.filter((g) => g.canh_bao && g.sl_dat > 0).length,
    },
    theo_phan_loai: Object.values(theoPhanLoai).sort((a, b) => (UU_TIEN[a.phan_loai] || 9) - (UU_TIEN[b.phan_loai] || 9)),
    phan_loai_ma_goc: phanLoaiGoc,
    rows,
  };
}

module.exports = { duKienNhap, sapoCreds, sapoFetch, THAM_SO };
