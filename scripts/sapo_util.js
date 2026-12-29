// Tiện ích chung: Sapo Admin REST (Basic Auth) — docs.sapo.vn/docs/api/admin-rest/overview/
const fs = require('fs');
const path = require('path');

function loadEnvFile(p) {
  const out = {};
  if (!fs.existsSync(p)) return out;
  fs.readFileSync(p, 'utf8')
    .split(/\r?\n/)
    .forEach((l) => {
      const m = l.match(/^\s*([^#=]+)=(.*)$/);
      if (m) out[m[1].trim()] = m[2].trim();
    });
  return out;
}

function loadSapoEnv() {
  const beEnv = loadEnvFile(path.join(__dirname, '..', 'be', '.env'));
  const vnEnv = loadEnvFile(path.join(__dirname, '..', '..', 'Việt Nam', '.env'));
  const env = { ...beEnv, ...vnEnv, ...process.env };
  const DB_URL =
    env.SUPABASE_DB_URL ||
    (env.SUPABASE_POOL_URL || '').replace(':6543/', ':5432/');
  const STORE = env.SAPO_STORE_URL;
  const API_KEY = env.SAPO_API_KEY;
  const API_SECRET = env.SAPO_API_SECRET;
  if (!DB_URL || !STORE || !API_KEY || !API_SECRET) {
    throw new Error('Thiếu SUPABASE_DB_URL hoặc SAPO_STORE_URL / SAPO_API_KEY / SAPO_API_SECRET');
  }
  const auth = 'Basic ' + Buffer.from(`${API_KEY}:${API_SECRET}`).toString('base64');
  const base = STORE.replace(/\/+$/, '') + '/admin';
  return { DB_URL, auth, base };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function vnDate(iso) {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return new Date(d.getTime() + 7 * 3600_000).toISOString().slice(0, 10);
}

function toIsoUtc(d) {
  if (!d) return null;
  const x = d instanceof Date ? d : new Date(String(d));
  if (Number.isNaN(x.getTime())) return null;
  return x.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/**
 * Ngày phễu theo Sapo Admin REST (orders + fulfillments):
 * - Chốt: created_on (VN date)
 * - Xuất: fulfillment.created_on, status = success (giao thành công)
 * - TC: fulfillment.delivered_on; không bịa từ ngày chốt khi thiếu delivered_on
 *   Mua tại cửa hàng (delivery_method = pick_up, Sapo không ghi trạng thái giao): khách cầm về luôn → TC = ngày xuất.
 */
/** Ngày hủy/hoàn Sapo — khớp lọc theo thời gian cập nhật TT trên admin. */
function hoanHuyDatesFromOrder(o) {
  const ngay_huy = vnDate(o.cancelled_on || o.cancelled_at);
  const fs = String(o.financial_status || '').toLowerCase();
  const evt = vnDate(o.closed_at || o.modified_on || o.updated_at || o.cancelled_on);
  let ngay_hoan = null;
  let ngay_hoan_1p = null;
  if (fs === 'refunded') ngay_hoan = evt;
  else if (fs === 'partially_refunded') ngay_hoan_1p = evt;
  return { ngay_huy, ngay_hoan, ngay_hoan_1p };
}

function funnelDatesFromOrder(o) {
  let ngayXuatKho = null; // ngày hàng thật sự ra khỏi kho, như kế toán (chốt 29/12/2026); mới tạo phiếu giao thì chưa tính là xuất
  let ngayTc = null;
  for (const f of o.fulfillments || []) {
    const st = String(f.status || '').toLowerCase();
    if (st !== 'success') continue;
    const ship = vnDate(f.created_on);
    const roi = vnDate(f.issued_on);
    if (roi && (!ngayXuatKho || roi < ngayXuatKho)) ngayXuatKho = roi;
    const del = vnDate(f.delivered_on);
    if (del && (!ngayTc || del < ngayTc)) ngayTc = del;
    if (!del && f.delivery_method === 'pick_up' && !f.shipment_status && ship && (!ngayTc || ship < ngayTc)) ngayTc = ship;
    if (!ngayTc && f.shipment_status === 'delivered') {
      const t = vnDate(f.modified_on);
      if (t && (!ngayTc || t < ngayTc)) ngayTc = t;
    }
  }
  return {
    ngay_chot: vnDate(o.created_on || o.created_at),
    ngay_xuat: ngayXuatKho,
    ngay_thanh_cong: ngayTc,
  };
}

async function sapoGet(base, auth, endpoint) {
  for (let attempt = 0; attempt < 6; attempt++) {
    let res;
    try {
      res = await fetch(`${base}/${endpoint}`, {
      headers: { Authorization: auth, Accept: 'application/json' },
    });
    } catch (e) {
      // rớt mạng / connect timeout → chờ rồi thử lại
      if (attempt >= 4) throw e;
      await sleep(3000 * (attempt + 1));
      continue;
    }
    if (res.status === 429 || res.status >= 500) {
      await sleep(Number(res.headers.get('retry-after') || '3') * 1000);
      continue;
    }
    if (!res.ok) throw new Error(`HTTP ${res.status} on ${endpoint}`);
    return res.json();
  }
  throw new Error(`Retry exhausted on ${endpoint}`);
}

function parseIsoUtc(s) {
  if (!s) return null;
  const d = new Date(String(s).replace('Z', '+00:00'));
  return Number.isNaN(d.getTime()) ? null : d;
}

function fmtIsoUtc(d) {
  return d.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/** Paginate orders theo created_on (Sapo cần min/max để trả list; page×limit ≤ 30000). */
async function fetchOrdersByCreatedOn(base, auth, createdMin, createdMax, onProgress) {
  const seen = new Set();
  const out = [];
  const floor = parseIsoUtc(createdMin) || new Date('2020-01-01T00:00:00Z');
  let cursorMax = createdMax ? parseIsoUtc(createdMax) : null;
  let idle = 0;

  while (true) {
    let qs = 'orders.json?limit=250';
    if (createdMin) qs += `&created_on_min=${encodeURIComponent(createdMin)}`;
    if (cursorMax) qs += `&created_on_max=${encodeURIComponent(fmtIsoUtc(cursorMax))}`;

    const batch = [];
    for (let page = 1; page <= 120; page++) {
      const data = await sapoGet(base, auth, `${qs}&page=${page}`);
      const items = data.orders || [];
      for (const o of items) {
        const id = o.id;
        if (id != null && seen.has(id)) continue;
        if (id != null) seen.add(id);
        batch.push(o);
        out.push(o);
      }
      if (onProgress) onProgress(page, out.length);
      if (items.length < 250) break;
      await sleep(550);
    }

    if (!batch.length) break;

    let oldest = null;
    for (const o of batch) {
      const d = parseIsoUtc(o.created_on || o.created_at);
      if (d && (!oldest || d < oldest)) oldest = d;
    }
    if (!oldest || oldest <= floor) break;

    const nxt = new Date(oldest.getTime() - 1000);
    const nxtStr = fmtIsoUtc(nxt);
    const curStr = cursorMax ? fmtIsoUtc(cursorMax) : null;
    if (curStr === nxtStr) {
      idle += 1;
      if (idle >= 3) break;
    } else idle = 0;
    cursorMax = nxt;

    if (seen.size > 50000) {
      const keep = [...seen].slice(-10000);
      seen.clear();
      for (const id of keep) seen.add(id);
    }
  }
  return out;
}

/** Lấy orders theo modified_on (cửa sổ ISO UTC), tránh trùng id. */
async function fetchOrdersByModified(base, auth, modifiedMin, modifiedMax, onProgress) {
  const byId = new Map();
  let endpoint = `orders.json?limit=250`;
  if (modifiedMin) endpoint += `&modified_on_min=${encodeURIComponent(modifiedMin)}`;
  if (modifiedMax) endpoint += `&modified_on_max=${encodeURIComponent(modifiedMax)}`;
  for (let page = 1; page <= 5000; page++) {
    const data = await sapoGet(base, auth, `${endpoint}&page=${page}`);
    const batch = data.orders || [];
    const before = byId.size;
    for (const o of batch) byId.set(o.id, o);
    if (onProgress) onProgress(page, byId.size);
    if (batch.length < 250 || byId.size === before) break;
    await sleep(550);
  }
  return [...byId.values()];
}

function spuOf(sku) {
  const s = String(sku || '')
    .trim()
    .toUpperCase();
  if (!s) return null;
  return s.includes('-') ? s.split('-')[0] : s;
}

module.exports = {
  loadSapoEnv,
  vnDate,
  toIsoUtc,
  funnelDatesFromOrder,
  hoanHuyDatesFromOrder,
  sapoGet,
  fetchOrdersByModified,
  fetchOrdersByCreatedOn,
  spuOf,
  sleep,
};