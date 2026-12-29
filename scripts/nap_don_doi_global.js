#!/usr/bin/env node
/**
 * Global: đơn nào là đơn đổi hàng (chốt 28/12/2026: DT chốt và xuất chỉ tính 1 đơn khi khách đổi hàng).
 * Đọc ghi chú đơn trên POS, đơn có chữ «đơn đổi …» thì ghi mã đơn và các số trong ghi chú vào be/.cache/don_doi_global.json
 * cho be/lib/donDoiGlobal.js dùng. Không lưu ghi chú, tên hay số điện thoại khách. Chỉ đọc POS.
 * Cùng lượt đọc đó, ghi đơn đến từ page nào vào be/.cache/page_don_global.json cho trang Đơn vị kinh doanh Global.
 * Chạy: node scripts/nap_don_doi_global.js
 */
const fs = require('fs');
const path = require('path');
if (!fs.existsSync(path.join(__dirname, '..', 'be', 'lib', 'donDoiGlobal.js'))) {
  console.log('[don-doi-global] không có be/lib ở đây, bỏ qua');
  process.exit(0);
}
const { FILE_DOI } = require('../be/lib/donDoiGlobal');
const { duongDan } = require('../be/lib/tepDuLieu');

const env = { ...process.env };
const FILE_ENV = path.join(__dirname, '..', '..', 'Global', 'pancake', '.env');
if (fs.existsSync(FILE_ENV)) {
  for (const l of fs.readFileSync(FILE_ENV, 'utf8').split(/\r?\n/)) {
    const m = l.match(/^\s*([^#=]+)=(.*)$/);
    if (m && !env[m[1].trim()]) env[m[1].trim()] = m[2].trim();
  }
}
const TU = Date.parse('2026-01-01T00:00:00+07:00') / 1000;
const BUOC = 15 * 86400;

async function trang(tu, den, p) {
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
    await new Promise((x) => setTimeout(x, 1500 * lan));
  }
}

(async () => {
  const hang = [];
  const nay = Math.floor(Date.now() / 1000);
  for (let t = TU; t <= nay; t += BUOC) hang.push([t, Math.min(t + BUOC - 1, nay)]);
  const don = {};
  const page = {}; // mã page → tên
  const donPage = {}; // mã đơn → mã page
  let doc = 0;
  await Promise.all(Array.from({ length: 5 }, async () => {
    for (let x = hang.shift(); x; x = hang.shift()) {
      for (let p = 1, tp = 1; p <= tp; p++) {
        const j = await trang(x[0], x[1], p);
        tp = j.total_pages || 1;
        for (const o of j.data || []) {
          doc++;
          if (o.page_id && o.page?.name) {
            page[o.page_id] = o.page.name.trim();
            donPage[String(o.id)] = String(o.page_id);
          }
          const note = String(o.note || '').normalize('NFC');
          if (/đơn\s+đổi/i.test(note)) don[String(o.id)] = [...new Set((note.match(/\d+/g) || []).filter((s) => s.length >= 4 && s.length <= 15 && !/^0/.test(s)))];
        }
      }
    }
  }));
  const so = Object.keys(don).length;
  if (!so) throw new Error('không đọc được đơn đổi nào, không ghi file');
  // Chỉ giữ số trùng mã đơn thật; còn lại là giá tiền, số điện thoại.
  const { dbQuery } = require('../be/lib/db');
  const co = new Set((await dbQuery('SELECT order_id FROM global.fact_don_hang_moi_nhat WHERE order_id = ANY($1)', [[...new Set(Object.values(don).flat())]])).rows.map((r) => r.order_id));
  for (const k in don) don[k] = don[k].filter((s) => s !== k && co.has(s));
  fs.mkdirSync(path.dirname(FILE_DOI), { recursive: true });
  fs.writeFileSync(FILE_DOI, JSON.stringify({ luc: new Date().toISOString(), don }));
  fs.writeFileSync(duongDan('page_don_global'), JSON.stringify({ luc: new Date().toISOString(), page, don: donPage }));
  console.log(`[don-doi-global] ${doc} đơn → ${so} đơn đổi hàng, ${Object.keys(donPage).length} đơn có page`);
  process.exit(0);
})().catch((e) => { console.error('[don-doi-global]', e.message); process.exit(1); });
