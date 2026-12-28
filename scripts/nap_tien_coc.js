#!/usr/bin/env node
/**
 * Việt Nam + Đồ da: tiền khách đã đưa của các đơn MỚI CỌC mà hàng đã về lại kho hết (chốt 27/12/2026: chỉ tính tiền cọc).
 * Database không có số tiền đã thu nên đọc từ Sapo, ghi ra be/.cache/tien_coc.json cho be/lib/donDoi.js dùng.
 * Chỉ đọc Sapo và database. Chạy: node scripts/nap_tien_coc.js
 */
const fs = require('fs');
const path = require('path');
if (!fs.existsSync(path.join(__dirname, '..', 'be', 'lib', 'donDoi.js'))) {
  console.log('[tien-coc] không có be/lib ở đây, bỏ qua');
  process.exit(0);
}
const { dbQuery, runWithSchema } = require('../be/lib/db');
const { SQL_COC_TRA_HET, FILE_COC } = require('../be/lib/donDoi');
const { sapoCreds, sapoFetch } = require('../be/lib/duKienNhap');

(async () => {
  const ks = new Set();
  for (const tt of ['vietnam', 'do_da']) {
    await runWithSchema(tt, async () => { for (const r of (await dbQuery(SQL_COC_TRA_HET)).rows) ks.add(r.k); });
  }
  const c = sapoCreds();
  const ds = [...ks];
  const nhom = [];
  for (let i = 0; i < ds.length; i += 50) nhom.push(ds.slice(i, i + 50));
  const don = {};
  for (let i = 0; i < nhom.length; i += 3) {
    await Promise.all(nhom.slice(i, i + 3).map(async (g) => {
      const res = await sapoFetch(`${c.base}/orders.json?limit=50&ids=${g.join(',')}`, c.auth);
      if (!res.ok) throw new Error(`Sapo orders ${res.status}`);
      for (const o of (await res.json()).orders || []) don[o.id] = Math.max(0, Number(o.total_received || 0) - Number(o.total_refunded || 0));
    }));
  }
  const thieu = ds.filter((k) => !(k in don)).length;
  if (thieu) throw new Error(`Sapo thiếu ${thieu}/${ds.length} đơn, không ghi file`);
  fs.mkdirSync(path.dirname(FILE_COC), { recursive: true });
  fs.writeFileSync(FILE_COC, JSON.stringify({ luc: new Date().toISOString(), don }));
  console.log(`[tien-coc] ${ds.length} đơn mới cọc, hàng đã về kho hết`);
  process.exit(0);
})().catch((e) => { console.error('[tien-coc]', e.message); process.exit(1); });
