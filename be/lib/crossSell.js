/**
 * Cross-sell có đẩy được tồn xấu không (chỉ Việt Nam).
 *
 * - Kỳ chốt, danh sách mã tồn xấu và điều kiện đơn dùng CHUNG với trang «Hiệu quả đẩy tồn xấu»:
 *   đơn từ sau ngày chốt đến cuối kỳ, bỏ đơn hủy, xuất hủy, đơn 0đ, kho loại trừ.
 * - Loại đơn theo tag Sapo: Cross-sell / Bán kèm / Upsale (sale tự gắn). Một đơn có thể có nhiều tag.
 * - Nhân viên = người phụ trách đơn trên Sapo; team đọc từ tên nhân viên (vd. «… KD1»).
 */
const { dbQuery, currentSchema } = require('./db');
const queries = require('./queries');
const { sapoCreds, sapoFetch } = require('./duKienNhap');

const USERS_TTL = 60 * 60 * 1000;
const CHUA_RO = 'Chưa ghi team';
let usersCache = null; // { at, map: Map(id → tên) }

/** Tên nhân viên từ Sapo (cache 1 giờ). Lỗi → dùng bản cũ, không có thì trả null và trang hiện mã NV. */
async function sapoUsers() {
  if (usersCache && Date.now() - usersCache.at < USERS_TTL) return usersCache.map;
  const c = sapoCreds();
  if (!c) return usersCache?.map || null;
  try {
    const map = new Map();
    for (let page = 1; page <= 10; page++) {
      const res = await sapoFetch(`${c.base}/users.json?limit=250&page=${page}`, c.auth);
      if (!res.ok) throw new Error(`Sapo users ${res.status}`);
      const list = (await res.json()).users || [];
      for (const u of list) {
        map.set(String(u.id), [u.last_name, u.first_name].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim());
      }
      if (list.length < 250) break;
    }
    usersCache = { at: Date.now(), map };
    return map;
  } catch (e) {
    console.warn('[cross-sell]', e.message || e);
    return usersCache?.map || null;
  }
}

function teamOf(ten) {
  const m = String(ten || '')
    .normalize('NFC')
    .toUpperCase()
    .match(/KD ?[1-9]|NLB|TAV|STORE|ĐỒ DA|TMĐT|TMDT|LAM NGỌC|SALE ĐÁ/);
  if (!m) return CHUA_RO;
  return m[0].replace(/^KD /, 'KD').replace('TMDT', 'TMĐT');
}

function loaiOf(tags) {
  const out = new Set();
  for (const raw of String(tags || '').split(',')) {
    const t = raw.normalize('NFC').toLowerCase().replace(/[\s-]+/g, ' ').trim();
    if (/^cross ?s(ale|ell)$/.test(t)) out.add('cross');
    else if (t === 'bán kèm') out.add('kem');
    else if (/^up ?s(ale|ell)$/.test(t)) out.add('up');
  }
  return [...out];
}

const LA_PHU = /^h[ộo]p(\s|$)|kh[ăa]n\s*lau|n[ưu][ớo]c\s*r[ửu]a|b[ộo]\s*đo\s*ni|đánh sáng|giấy đảm bảo/i;

async function crossSell(q = {}) {
  if (currentSchema() !== 'vietnam') {
    return { supported: false, message: 'Cross-sell chỉ có cho Việt Nam (theo tag đơn Sapo).' };
  }
  const [dtx, users] = await Promise.all([
    queries.dayTonXau({ ...q, trang_thai_day: 'All' }),
    sapoUsers(),
  ]);
  const { snap, asOf } = dtx;
  if (!snap || !asOf) return { supported: true, snap: snap || null, asOf: asOf || null, orders: [], note: dtx.note };
  const cohort = [...new Set((dtx.rows || []).map((r) => r.spu_key).filter(Boolean))];

  const p = [snap, asOf, cohort];
  let khoWhere = '';
  if (q.kho && q.kho !== 'All') {
    p.push(q.kho);
    khoWhere = ` AND l.name = ${queries.sqlGiaTriKho(`$${p.length}`, q.kho)}`;
  }
  const r = await dbQuery(
    `WITH l AS (
       SELECT o.order_name AS order_id, o.date_key::text AS ngay, coalesce(o.tags,'') AS tags,
              o.staff_key::text AS nv, greatest(o.subtotal_price - coalesce(dd.tru,0),0)::float AS tien,
              ol.spu AS spu_key, coalesce(ol.title,'') AS ten, ol.quantity::float AS sl,
              (coalesce(ol.line_amount,0) * (1 - coalesce(dd.ty_le,0)))::float AS dt,
              coalesce(ol.spu = ANY($3::text[]), false) AS tx
       FROM vietnam.fact_order_line ol
       JOIN vietnam.fact_order o ON o.order_key = ol.order_key
       LEFT JOIN vietnam.don_doi_tam dd ON dd.k = o.order_key::text -- đơn đổi hàng: xem donDoi.js
       LEFT JOIN vietnam.dim_location l ON l.location_key = ol.location_key
       WHERE o.cancelled_at IS NULL
         AND ol.date_key > $1::date AND ol.date_key <= $2::date
         AND NOT EXISTS (SELECT 1 FROM vietnam.kho_loai_tru x WHERE x.kho = l.name)
         AND NOT (lower(coalesce(o.tags,'')) ~ 'xuất\\s*h[uủ]y|xuat\\s*huy'
                  OR lower(coalesce(o.note,'')) ~ 'xuất\\s*h[uủ]y|xuat\\s*huy')
         AND coalesce(o.subtotal_price,0) > 0
         AND ol.quantity > 0 ${khoWhere}
     )
     SELECT * FROM l
     WHERE order_id IN (
       SELECT order_id FROM l
       WHERE tx OR lower(tags) ~ 'cross|bán kèm|up[ -]?s(ale|ell)'
     )`,
    p
  );

  const don = new Map();
  for (const x of r.rows) {
    if (!don.has(x.order_id)) {
      const tenNv = users?.get(x.nv) || (x.nv ? `NV ${x.nv}` : '—');
      don.set(x.order_id, {
        order_id: x.order_id,
        ngay: x.ngay,
        nv: tenNv,
        team: teamOf(tenNv),
        loai: loaiOf(x.tags),
        tien: Number(x.tien) || 0,
        sl_tx: 0,
        dt_tx: 0,
        items: [],
      });
    }
    const d = don.get(x.order_id);
    if (x.tx) {
      d.sl_tx += Number(x.sl) || 0;
      d.dt_tx += Number(x.dt) || 0;
    }
    const ten = x.ten.normalize('NFC').trim();
    // Hộp, khăn lau, nước rửa, dịch vụ đi kèm: không hiện cho đỡ rối.
    if (x.tx || !LA_PHU.test(ten)) {
      d.items.push({ spu_key: x.spu_key || '', ten, sl: Number(x.sl) || 0, dt: Number(x.dt) || 0, tx: x.tx });
    }
  }
  const orders = [...don.values()]
    .filter((d) => d.loai.length || d.sl_tx > 0)
    .map((d) => ({ ...d, items: d.items.sort((a, b) => Number(b.tx) - Number(a.tx) || b.dt - a.dt) }))
    .sort((a, b) => Number(b.sl_tx > 0) - Number(a.sl_tx > 0) || b.ngay.localeCompare(a.ngay));

  const coTx = orders.filter((d) => d.sl_tx > 0);
  return {
    supported: true,
    snap,
    asOf,
    so_ma_cohort: cohort.length,
    co_ten_nv: !!users,
    don_tx: coTx.length,
    don_tx_khong_tag: coTx.filter((d) => !d.loai.length).length,
    orders,
  };
}

module.exports = { crossSell };
