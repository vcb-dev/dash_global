/**
 * Đơn vị kinh doanh K1–K5 (chỉ Việt Nam).
 *
 * - Danh sách kênh lấy từ sheet BC1 (Google Sheets, xem công khai): DVKD · Tên · Tên kênh · Nền tảng · ID.
 * - Đơn Sapo có tag page bán: `page_<tên page>`, `page_id_<ID page FB>`, `tiktok_business_<tên kênh>`.
 *   Khớp tên kênh (bỏ dấu cách / gạch / chấm, không phân biệt hoa thường) hoặc ID với sheet → đơn vị.
 * - Doanh thu = tổng tiền đơn (bỏ đơn hủy / hoàn), như DT chốt.
 * - Đẩy tồn: SL + DT (phân bổ tổng tiền đơn theo giá niêm yết × SL dòng) theo phân khúc SPU hiện tại.
 *   Bỏ hộp, khăn lau, nước rửa bạc, dịch vụ, mã trung gian (như ô SL bán).
 */
const { dbQuery, currentSchema } = require('./db');
const queries = require('./queries');

const SHEET_ID = process.env.DVKD_SHEET_ID || '1EjPvwBL7FnOBDuzd4BiZINxKKQlaF5pG2tqapR5lZLw';
const SHEET_GID = process.env.DVKD_SHEET_GID || '0';
const DON_VI = ['K1', 'K2', 'K3', 'K4', 'K5'];
const PK_THU_TU = ['Bán chạy', 'Bán thường', 'Bán chậm', 'Tồn xấu', 'Hàng mới', 'Khác'];
const SHEET_TTL_MS = 10 * 60 * 1000;

let sheetCache = { at: 0, rows: null, err: null };

function parseCsv(s) {
  const rows = [];
  let row = [];
  let f = '';
  let q = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"') {
        if (s[i + 1] === '"') {
          f += '"';
          i++;
        } else q = false;
      } else f += c;
    } else if (c === '"') q = true;
    else if (c === ',') {
      row.push(f);
      f = '';
    } else if (c === '\n') {
      row.push(f.replace(/\r$/, ''));
      rows.push(row);
      row = [];
      f = '';
    } else f += c;
  }
  if (f || row.length) {
    row.push(f);
    rows.push(row);
  }
  return rows;
}

/** Đọc sheet BC1 (cache 10 phút; lỗi mạng → dùng bản cũ nếu có). */
async function loadSheet() {
  if (sheetCache.rows && Date.now() - sheetCache.at < SHEET_TTL_MS) return sheetCache.rows;
  try {
    const url = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/export?format=csv&gid=${SHEET_GID}`;
    const res = await fetch(url, { redirect: 'follow' });
    if (!res.ok) throw new Error(`sheet HTTP ${res.status}`);
    const csv = await res.text();
    const all = parseCsv(csv);
    const head = (all[0] || []).map((h) => String(h).trim().toLowerCase());
    const col = (name, fb) => {
      const i = head.indexOf(name);
      return i >= 0 ? i : fb;
    };
    const iDv = col('dvkd', 0);
    const iTen = col('tên', 1);
    const iKenh = col('tên kênh', 3);
    const iNt = col('nền tảng', 4);
    const iId = col('id', 7);
    const iSt = col('trạng thái kênh', 9);
    const rows = all
      .slice(1)
      .map((r) => ({
        dv: String(r[iDv] || '').trim(),
        nguoi: String(r[iTen] || '').trim(),
        kenh: String(r[iKenh] || '').replace(/\s+/g, ' ').trim(),
        nen_tang: String(r[iNt] || '').trim(),
        id: String(r[iId] || '').replace(/^@/, '').trim(),
        trang_thai: String(r[iSt] || '').trim(),
      }))
      .filter((r) => r.dv);
    sheetCache = { at: Date.now(), rows, err: null };
    return rows;
  } catch (e) {
    if (sheetCache.rows) return sheetCache.rows;
    throw new Error(`Không đọc được sheet đơn vị kinh doanh: ${e.message || e}`);
  }
}

const norm = (s) =>
  String(s || '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/[\s_\-.·]+/g, ' ')
    .trim();

function buildMatcher(sheet) {
  const byName = new Map();
  const byId = new Map();
  const info = new Map(); // norm(kenh) → { nguoi, nen_tang }
  for (const r of sheet) {
    if (r.kenh) {
      const k = norm(r.kenh);
      if (!byName.has(k)) byName.set(k, new Set());
      byName.get(k).add(r.dv);
      if (!info.has(k)) info.set(k, { nguoi: new Set(), nen_tang: new Set() });
      if (r.nguoi) info.get(k).nguoi.add(r.nguoi);
      if (r.nen_tang) info.get(k).nen_tang.add(r.nen_tang);
    }
    if (r.id && /^\d{6,}$/.test(r.id)) byId.set(r.id, { dv: r.dv, kenh: r.kenh });
  }
  /** Trả { dv: Set, page: tên page đầu tiên, nguon } cho mảng tag của đơn. */
  return (tags) => {
    const dv = new Set();
    let page = null;
    let coTagPage = false;
    for (const t of tags) {
      let m = t.match(/^page_id_(\d+)$/);
      if (m) {
        coTagPage = true;
        const hit = byId.get(m[1]);
        if (hit) {
          dv.add(hit.dv);
          page = page || hit.kenh;
        }
        continue;
      }
      if (/^tiktok_business_id_/.test(t)) {
        coTagPage = true;
        continue;
      }
      m = t.match(/^(page|tiktok_business)_(.+)$/);
      if (m) {
        coTagPage = true;
        const name = m[2].trim();
        const set = byName.get(norm(name));
        if (set) set.forEach((x) => dv.add(x));
        page = page || name;
      }
    }
    return { dv, page, coTagPage, info };
  };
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

async function loadOrders(from, to) {
  const r = await dbQuery(
    `SELECT o.order_name AS order_id, coalesce(o.tags,'') AS tags, coalesce(o.channel_key,'') AS kenh,
            m.tong_sau_giam::float AS tien
     FROM vietnam.fact_order o
     JOIN vietnam.fact_don_hang_moi_nhat m ON m.order_id = o.order_name
     WHERE o.date_key BETWEEN $1::date AND $2::date
       AND m.trang_thai_ten NOT IN ('canceled','returned')`,
    [from, to]
  );
  return r.rows;
}

/** Dòng hàng bán (bỏ hộp/quà/DV/TG) + phân khúc, kèm DT phân bổ từ tổng tiền đơn. */
async function loadLines(orderIds) {
  if (!orderIds.length) return [];
  const r = await dbQuery(
    `WITH l AS (
       SELECT ct.order_id, ct.spu_key, coalesce(ct.ten_san_pham,'') AS ten, ct.so_luong::float AS sl,
              (ct.so_luong * coalesce(ct.gia_niem_yet,0))::float AS gt,
              coalesce(nullif(btrim(d.phan_khuc),''),'Khác') AS pk,
              (
                upper(left(btrim(coalesce(ct.spu_key,'')),2)) IN ('HK','H0')
                OR coalesce(ct.ten_san_pham,'') ~* '^h[ộo]p([[:space:]]|$)'
                OR coalesce(ct.ten_san_pham,'') ~* 'kh[ăa]n[[:space:]]*lau|n[ưu][ớo]c[[:space:]]*r[ửu]a'
                OR coalesce(d.loai_ma,'') = 'Hộp/Phụ kiện'
              ) AS la_phu,
              (
                upper(left(btrim(coalesce(ct.spu_key,'')),2)) NOT IN ('HK','H0')
                AND coalesce(ct.ten_san_pham,'') !~* '^h[ộo]p([[:space:]]|$)'
                AND coalesce(ct.ten_san_pham,'') !~* 'kh[ăa]n[[:space:]]*lau|n[ưu][ớo]c[[:space:]]*r[ửu]a'
                AND coalesce(d.phan_khuc,'') NOT IN ('Dịch vụ/Đặt hàng','Mã trung gian')
                AND coalesce(d.loai_ma,'') NOT IN ('Hộp/Phụ kiện','Khác/Dịch vụ')
              ) AS hang_ban
       FROM vietnam.fact_don_hang_ct_moi_nhat ct
       LEFT JOIN vietnam.dim_spu d ON d.spu_key = ct.spu_key
       WHERE ct.order_id = ANY($1::text[])
     )
     SELECT l.order_id, l.spu_key, l.ten, l.pk, l.la_phu, l.hang_ban, l.sl, l.gt,
            sum(l.gt) OVER (PARTITION BY l.order_id) AS gt_don
     FROM l`,
    [orderIds]
  );
  return r.rows;
}

function emptyUnit(dv) {
  return { dv, don: 0, dt: 0, don_prev: 0, dt_prev: 0, sl: 0, pk: {} };
}


/**
 * Tồn xấu đã đẩy theo đơn vị — cùng cohort với trang «Hiệu quả đẩy tồn xấu» (VN gộp mọi kho):
 * SPU tồn xấu tại ngày chốt, bán trong (chốt, cuối kỳ] ở đơn đã gán đơn vị.
 */
async function tonXauTheoDonVi(q, classify) {
  let dtx;
  try {
    dtx = await queries.dayTonXau({ from: q.from, to: q.to, __project: 'vietnam' });
  } catch (e) {
    return { error: e.message || String(e) };
  }
  const snap = dtx?.snap;
  const asOf = dtx?.asOf;
  const cohort = [...new Set((dtx?.rows || []).map((r) => r.spu_key).filter(Boolean))];
  if (!snap || !asOf || !cohort.length) return { snap, as_of: asOf, so_ma_cohort: cohort.length, units: [], khac: null };

  // Cùng điều kiện với trang «Hiệu quả đẩy tồn xấu»: dòng đơn sau ngày chốt → cuối kỳ, bỏ đơn hủy,
  // kho loại trừ, đơn xuất hủy và đơn 0đ.
  const r = await dbQuery(
    `SELECT o.order_name AS order_id, coalesce(o.tags,'') AS tags, coalesce(o.channel_key,'') AS kenh,
            ol.spu AS spu_key, ol.quantity::float AS sl, coalesce(ol.line_amount,0)::float AS dt
     FROM vietnam.fact_order_line ol
     JOIN vietnam.fact_order o ON o.order_key = ol.order_key
     LEFT JOIN vietnam.dim_location l ON l.location_key = ol.location_key
     WHERE o.cancelled_at IS NULL
       AND ol.date_key > $1::date AND ol.date_key <= $2::date
       AND ol.spu = ANY($3::text[])
       AND NOT EXISTS (SELECT 1 FROM vietnam.kho_loai_tru x WHERE x.kho = l.name)
       AND NOT (lower(coalesce(o.tags,'')) ~ 'xuất\\s*h[uủ]y|xuat\\s*huy'
                OR lower(coalesce(o.note,'')) ~ 'xuất\\s*h[uủ]y|xuat\\s*huy')
       AND coalesce(o.subtotal_price,0) > 0
       AND ol.quantity > 0`,
    [snap, asOf, cohort]
  );
  const dvOf = new Map();
  for (const l of r.rows) {
    if (dvOf.has(l.order_id)) continue;
    const { k, ngoai } = classify(l);
    dvOf.set(l.order_id, k.length === 1 && !ngoai.length ? k[0] : null);
  }
  const acc = new Map();
  const det = new Map();
  const get = (key) => {
    if (!acc.has(key)) acc.set(key, { dv: key, ma: new Set(), don: new Set(), sl: 0, dt: 0 });
    return acc.get(key);
  };
  for (const l of r.rows) {
    const key = dvOf.get(l.order_id) || 'Chưa gán';
    const a = get(key);
    a.ma.add(l.spu_key);
    a.don.add(l.order_id);
    a.sl += Number(l.sl) || 0;
    a.dt += Number(l.dt) || 0;
    const dk = `${key}|${l.spu_key}`;
    if (!det.has(dk)) det.set(dk, { dv: key, spu_key: l.spu_key, don: new Set(), sl: 0, dt: 0 });
    const d = det.get(dk);
    d.don.add(l.order_id);
    d.sl += Number(l.sl) || 0;
    d.dt += Number(l.dt) || 0;
  }
  const spuInfo = new Map((dtx.rows || []).map((x) => [x.spu_key, x]));
  const chiTiet = [...det.values()]
    .map((d) => {
      const x = spuInfo.get(d.spu_key) || {};
      return {
        dv: d.dv,
        spu_key: d.spu_key,
        ten_san_pham: x.ten_san_pham || '',
        don: d.don.size,
        sl: d.sl,
        dt: d.dt,
        ton_luc_chot: Number(x.ton_luc_chot) || 0,
        gt_luc_chot: Number(x.gt_luc_chot) || 0,
        ton_hien_tai: Number(x.ton_hien_tai) || 0,
      };
    })
    .sort((a, b) => b.dt - a.dt || b.sl - a.sl);
  const out = (key) => {
    const a = acc.get(key);
    return { dv: key, so_ma: a ? a.ma.size : 0, don: a ? a.don.size : 0, sl: a ? a.sl : 0, dt: a ? a.dt : 0 };
  };
  const tongMa = new Set();
  for (const a of acc.values()) a.ma.forEach((m) => tongMa.add(m));
  return {
    snap,
    as_of: asOf,
    so_ma_cohort: cohort.length,
    ton_luc_chot: dtx.kpi?.ton_luc_chot ?? null,
    so_ma_da_day: tongMa.size,
    units: DON_VI.map(out),
    khac: out('Chưa gán'),
    chi_tiet: chiTiet,
  };
}

async function dvkd(q = {}) {
  if (currentSchema() !== 'vietnam') {
    return { supported: false, message: 'Trang Đơn vị kinh doanh chỉ có cho Việt Nam.' };
  }
  const from = String(q.from || '').slice(0, 10);
  const to = String(q.to || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) {
    return { supported: true, error: 'Thiếu khoảng ngày' };
  }
  const { prevFrom, prevTo } = prevMonthAlign(from, to);
  const sheet = await loadSheet();
  const match = buildMatcher(sheet);

  const [cur, prev] = await Promise.all([loadOrders(from, to), loadOrders(prevFrom, prevTo)]);

  const units = Object.fromEntries(DON_VI.map((d) => [d, emptyUnit(d)]));
  const pages = new Map(); // dv|page → row
  const chuaGan = new Map(); // nhóm → { don, dt }
  const pageLa = new Map(); // page chưa có trong sheet → { don, dt }
  const orderDv = new Map(); // order_id → dv (K1–K5)
  let tongDt = 0;
  let tongDon = 0;

  const classify = (o) => {
    const tags = o.tags.split(',').map((t) => t.trim()).filter(Boolean);
    const m = match(tags);
    const k = [...m.dv].filter((x) => DON_VI.includes(x));
    const ngoai = [...m.dv].filter((x) => !DON_VI.includes(x));
    return { m, k, ngoai };
  };

  for (const o of cur) {
    tongDt += o.tien;
    tongDon += 1;
    const { m, k, ngoai } = classify(o);
    let nhom = null;
    if (k.length === 1 && !ngoai.length) {
      const u = units[k[0]];
      u.don += 1;
      u.dt += o.tien;
      orderDv.set(o.order_id, k[0]);
      const key = `${k[0]}|${m.page || '(không rõ page)'}`;
      if (!pages.has(key)) {
        const inf = m.info.get(norm(m.page)) || { nguoi: new Set(), nen_tang: new Set() };
        pages.set(key, {
          dv: k[0],
          page: m.page || '(không rõ page)',
          nguoi: [...inf.nguoi].join(', '),
          nen_tang: [...inf.nen_tang].join(', '),
          don: 0,
          dt: 0,
        });
      }
      const p = pages.get(key);
      p.don += 1;
      p.dt += o.tien;
      continue;
    }
    if (k.length > 1 || (k.length && ngoai.length)) nhom = `Page trùng tên giữa nhiều đơn vị (${[...m.dv].sort().join(', ')})`;
    else if (ngoai.length) nhom = `Đơn vị khác (${ngoai.sort().join(', ')})`;
    else if (m.coTagPage) {
      nhom = 'Page chưa có trong sheet';
      if (m.page) {
        const x = pageLa.get(m.page) || { page: m.page, don: 0, dt: 0 };
        x.don += 1;
        x.dt += o.tien;
        pageLa.set(m.page, x);
      }
    } else nhom = KENH_TEN[o.kenh] || `Kênh ${o.kenh || 'không rõ'} (không tag page)`;
    const g = chuaGan.get(nhom) || { nhom, don: 0, dt: 0 };
    g.don += 1;
    g.dt += o.tien;
    chuaGan.set(nhom, g);
  }

  for (const o of prev) {
    const { k, ngoai } = classify(o);
    if (k.length === 1 && !ngoai.length) {
      units[k[0]].don_prev += 1;
      units[k[0]].dt_prev += o.tien;
    }
  }

  // Đẩy tồn: dòng hàng bán theo phân khúc
  const lines = await loadLines([...orderDv.keys()]);
  const tienDon = new Map(cur.map((o) => [o.order_id, o.tien]));
  const spuBan = new Map();
  for (const l of lines) {
    const dvL = orderDv.get(l.order_id);
    if (dvL && !l.la_phu && l.spu_key) {
      const k = `${dvL}|${l.spu_key}`;
      if (!spuBan.has(k)) {
        spuBan.set(k, { dv: dvL, spu_key: l.spu_key, ten_san_pham: l.ten, phan_khuc: l.pk, don: new Set(), sl: 0, dt: 0 });
      }
      const b = spuBan.get(k);
      b.don.add(l.order_id);
      b.sl += l.sl;
      b.dt += (l.gt_don > 0 ? l.gt / l.gt_don : 0) * (tienDon.get(l.order_id) || 0);
    }
    if (!l.hang_ban) continue;
    const dv = dvL;
    if (!dv) continue;
    const u = units[dv];
    const pk = PK_THU_TU.includes(l.pk) ? l.pk : 'Khác';
    const x = u.pk[pk] || (u.pk[pk] = { sl: 0, dt: 0 });
    const share = l.gt_don > 0 ? l.gt / l.gt_don : 0;
    x.sl += l.sl;
    x.dt += share * (tienDon.get(l.order_id) || 0);
    u.sl += l.sl;
  }

  const unitRows = DON_VI.map((d) => {
    const u = units[d];
    // Phần DT không thuộc dòng hàng bán (mã trung gian chưa đổi, dịch vụ, hộp…) dồn vào «Khác»
    const dtPk = Object.values(u.pk).reduce((s, x) => s + x.dt, 0);
    if (u.dt - dtPk > 1) {
      const k = u.pk['Khác'] || (u.pk['Khác'] = { sl: 0, dt: 0 });
      k.dt += u.dt - dtPk;
    }
    const ton = ['Bán chậm', 'Tồn xấu'].reduce((s, k) => s + (u.pk[k]?.sl || 0), 0);
    return {
      dv: d,
      don: u.don,
      dt: u.dt,
      tb_don: u.don ? u.dt / u.don : null,
      don_prev: u.don_prev,
      dt_prev: u.dt_prev,
      pct: u.dt_prev ? (u.dt - u.dt_prev) / u.dt_prev : null,
      sl: u.sl,
      sl_ton: ton,
      ty_le_ton: u.sl ? ton / u.sl : null,
      pk: PK_THU_TU.map((k) => ({ pk: k, sl: u.pk[k]?.sl || 0, dt: u.pk[k]?.dt || 0 })),
    };
  });

  const tonXau = await tonXauTheoDonVi(q, classify);

  const kenhSheet = sheet.filter((r) => DON_VI.includes(r.dv));
  return {
    supported: true,
    from,
    to,
    prev_from: prevFrom,
    prev_to: prevTo,
    tong_dt: tongDt,
    tong_don: tongDon,
    units: unitRows,
    pages: [...pages.values()].sort((a, b) => b.dt - a.dt),
    chua_gan: [...chuaGan.values()].sort((a, b) => b.dt - a.dt),
    page_chua_co: [...pageLa.values()].sort((a, b) => b.dt - a.dt),
    phan_khuc: PK_THU_TU,
    ton_xau: tonXau,
    spu_ban: [...spuBan.values()]
      .map((b) => ({ ...b, don: b.don.size }))
      .filter((b) => b.sl > 0 || b.dt > 0)
      .sort((a, b) => b.dt - a.dt || b.sl - a.sl),
    sheet: {
      so_kenh: kenhSheet.length,
      so_kenh_on: kenhSheet.filter((r) => /^on$/i.test(r.trang_thai)).length,
      doc_luc: new Date(sheetCache.at || Date.now()).toISOString(),
    },
  };
}

module.exports = { dvkd };
