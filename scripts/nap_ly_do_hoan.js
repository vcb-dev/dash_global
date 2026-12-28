#!/usr/bin/env node
/**
 * Lý do hoàn / hủy từng đơn cho 2 bảng hoàn, hủy ở trang Phân tích doanh thu. Chỉ đọc POS và Sapo.
 * Chỉ lưu mã đơn + tên loại lý do vào be/.cache/ly_do_hoan_huy.json, không lưu ghi chú hay thông tin khách.
 * Chạy: node scripts/nap_ly_do_hoan.js
 */
const fs = require('fs');
const path = require('path');
if (!fs.existsSync(path.join(__dirname, '..', 'be', 'lib', 'lyDoHoan.js'))) {
  console.log('[ly-do-hoan] không có be/lib ở đây, bỏ qua');
  process.exit(0);
}
const { FILE_LY_DO, loaiTheoGhiChu, loaiTraSapo, loaiHuySapo } = require('../be/lib/lyDoHoan');
const { sapoCreds, sapoFetch } = require('../be/lib/duKienNhap');

const env = { ...process.env };
const FILE_ENV = path.join(__dirname, '..', '..', 'Global', 'pancake', '.env');
if (fs.existsSync(FILE_ENV)) {
  for (const l of fs.readFileSync(FILE_ENV, 'utf8').split(/\r?\n/)) {
    const m = l.match(/^\s*([^#=]+)=(.*)$/);
    if (m && !env[m[1].trim()]) env[m[1].trim()] = m[2].trim();
  }
}
const TU = '2026-01-01';
const nghi = (ms) => new Promise((r) => setTimeout(r, ms));

async function posTrang(tu, den, p) {
  const u = new URL(`https://pos.pages.fm/api/v1/shops/${env.PANCAKE_SHOP_ID}/orders`);
  const q = { api_key: env.PANCAKE_API_KEY, page_size: 100, page_number: p, startDateTime: tu, endDateTime: den };
  for (const k in q) u.searchParams.set(k, q[k]);
  for (let lan = 1; ; lan++) {
    let loi;
    try {
      const r = await fetch(u, { signal: AbortSignal.timeout(25000) });
      if (r.ok) return await r.json();
      loi = `POS ${r.status}`;
    } catch (e) { loi = `POS lỗi ${e.name}`; }
    if (lan >= 4) throw new Error(loi);
    await nghi(1500 * lan);
  }
}

async function docGlobal() {
  const kq = {};
  const hang = [];
  const nay = Math.floor(Date.now() / 1000);
  const BUOC = 15 * 86400;
  for (let t = Date.parse(`${TU}T00:00:00+07:00`) / 1000; t <= nay; t += BUOC) hang.push([t, Math.min(t + BUOC - 1, nay)]);
  await Promise.all(Array.from({ length: 5 }, async () => {
    for (let x = hang.shift(); x; x = hang.shift()) {
      for (let p = 1, tp = 1; p <= tp; p++) {
        const j = await posTrang(x[0], x[1], p);
        tp = j.total_pages || 1;
        for (const o of j.data || []) {
          const l = [4, 5, 6, 15].includes(o.status) && loaiTheoGhiChu(o.note);
          if (l) kq[String(o.id)] = l;
        }
      }
    }
  }));
  return kq;
}

async function sapoHet(duong, khoa, xuLy) {
  const c = sapoCreds();
  const trang = async (p) => {
    for (let lan = 0; lan < 6; lan++) {
      const res = await sapoFetch(`${c.base}/${duong}&limit=250&page=${p}`, c.auth);
      if (res.ok) return (await res.json())[khoa] || [];
      if (res.status !== 429 && res.status < 500) throw new Error(`Sapo ${khoa} ${res.status}`);
      await nghi(1500 * (lan + 1));
    }
    throw new Error(`Sapo ${khoa} trang ${p}: thử lại nhiều lần vẫn lỗi`);
  };
  for (let p = 1, het = false; !het; p += 3) {
    for (const g of await Promise.all([0, 1, 2].map((i) => trang(p + i)))) {
      if (!g.length) het = true;
      g.forEach(xuLy);
    }
  }
}

async function docSapo() {
  const huy = {};
  const tra = {};
  await Promise.all([
    sapoHet(`orders.json?status=cancelled&created_on_min=${TU}T00:00:00Z`, 'orders', (o) => {
      const l = loaiHuySapo(o.cancel_reason, o.note);
      if (l) huy[o.id] = l;
    }),
    sapoHet('order_returns.json?sort=id', 'order_returns', (r) => {
      if (r.cancelled_on || r.status === 'canceled' || !r.order_id || tra[r.order_id]) return;
      const l = (r.line_items || []).map((x) => loaiTraSapo(x.return_reason, x.return_reason_note) || loaiTheoGhiChu(x.return_reason_note)).find(Boolean);
      if (l) tra[r.order_id] = l;
    }),
  ]);
  return { ...huy, ...tra };
}

(async () => {
  const [global, sapo] = await Promise.all([docGlobal(), docSapo()]);
  const [a, b] = [Object.keys(global).length, Object.keys(sapo).length];
  if (!a || !b) throw new Error('một bên không đọc được lý do nào, không ghi file');
  fs.mkdirSync(path.dirname(FILE_LY_DO), { recursive: true });
  fs.writeFileSync(FILE_LY_DO, JSON.stringify({ luc: new Date().toISOString(), global, sapo }));
  console.log(`[ly-do-hoan] có lý do: Global ${a} đơn, Sapo ${b} đơn`);
  process.exit(0);
})().catch((e) => { console.error('[ly-do-hoan]', e.message); process.exit(1); });
