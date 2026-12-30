#!/usr/bin/env node
/**
 * Việt Nam + Đồ da: phiếu khách trả hàng, từng món và ngày hàng về kho (chốt 28/12/2026: DT thành công chỉ trừ món bị trả, trừ vào ngày trả, như kế toán).
 * Phiếu trả của đơn sàn (TikTok, Shopee) mang mã riêng của sàn, không có mã đơn, nên phải nối theo order_id của Sapo.
 * Ghi be/.cache/don_tra.json cho be/lib/donDoi.js dùng. Phần «mon» (số món trả theo ngày tạo phiếu và SKU) cho trang Dự kiến nhập hàng. Phiếu đã hủy thì bỏ. Chỉ đọc Sapo. Chạy: node scripts/nap_don_tra.js
 */
const fs = require('fs');
const path = require('path');
if (!fs.existsSync(path.join(__dirname, '..', 'be', 'lib', 'donDoi.js'))) {
  console.log('[don-tra] không có be/lib ở đây, bỏ qua');
  process.exit(0);
}
const { FILE_TRA } = require('../be/lib/donDoi');
const { sapoCreds, sapoFetch } = require('../be/lib/duKienNhap');

const LUONG = 4;
const ngayVn = (t) => (t ? new Date(new Date(t).getTime() + 7 * 3600e3).toISOString().slice(0, 10) : null);
const nghi = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const c = sapoCreds();
  const trang = async (p) => {
    for (let lan = 0; lan < 6; lan++) {
      const res = await sapoFetch(`${c.base}/order_returns.json?limit=250&page=${p}`, c.auth);
      if (res.ok) return (await res.json()).order_returns || [];
      if (res.status !== 429 && res.status < 500) throw new Error(`Sapo order_returns ${res.status}`);
      await nghi(1500 * (lan + 1));
    }
    throw new Error(`Sapo order_returns trang ${p}: thử lại nhiều lần vẫn lỗi`);
  };
  const don = {};
  const dsPhieu = []; // [order_id, ngày, [[line_id, số lượng, tiền], …]]; hàng chưa về kho thì ngày để trống
  const mon = new Map(); // «ngày tạo phiếu|SKU» → số lượng trả
  let phieu = 0;
  let huy = 0;
  for (let p = 1, het = false; !het; p += LUONG) {
    const ds = await Promise.all(Array.from({ length: LUONG }, (_, i) => trang(p + i)));
    for (const g of ds) {
      if (!g.length) het = true;
      for (const r of g) {
        phieu++;
        if (r.cancelled_on || r.status === 'canceled' || r.status === 'cancelled') { huy++; continue; }
        for (const l of r.line_items || []) {
          const sku = String(l.sku || '').trim().toUpperCase();
          const sl = Number(l.quantity) || 0;
          const k = `${ngayVn(r.created_on)}|${sku}`;
          if (sku && sl) mon.set(k, (mon.get(k) || 0) + sl);
        }
        if (!r.order_id) continue;
        don[r.order_id] = 1;
        dsPhieu.push([String(r.order_id), ngayVn((r.restocked_ons || [])[0]),
          (r.line_items || []).map((l) => [String(l.line_item_id), Number(l.quantity) || 0, Number(l.discounted_subtotal) || 0])]);
      }
    }
  }
  const so = Object.keys(don).length;
  if (!so) throw new Error('không đọc được phiếu trả nào, không ghi file');
  fs.mkdirSync(path.dirname(FILE_TRA), { recursive: true });
  fs.writeFileSync(FILE_TRA, JSON.stringify({ luc: new Date().toISOString(), don: Object.keys(don), phieu: dsPhieu,
    mon: [...mon].map(([k, sl]) => [k.slice(0, 10), k.slice(11), sl]) }));
  console.log(`[don-tra] ${phieu} phiếu trả (${huy} đã hủy) → ${so} đơn có trả hàng`);
  process.exit(0);
})().catch((e) => { console.error('[don-tra]', e.message); process.exit(1); });
