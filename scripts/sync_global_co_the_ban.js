#!/usr/bin/env node
/**
 * Global: lưu «Có thể bán» của Pancake POS theo ngày → global.fact_co_the_ban.
 *  - ton_thuc_te = actual_remain_quantity (tồn thực tế trong kho)
 *  - co_the_ban  = remain_quantity (tồn thực tế − hàng giữ cho đơn mới / đã xác nhận / chờ xử lý)
 *  - khach_cho   = waiting_quantity (hàng trong đơn «chờ hàng» — POS KHÔNG trừ vào co_the_ban)
 * POS chỉ trả số lúc gọi, không có lịch sử → mỗi ngày 1 bản, chạy lại trong ngày thì thay bản của ngày đó.
 * Usage: node scripts/sync_global_co_the_ban.js [--dry]
 */
const fs = require('fs');
const path = require('path');
const { Client } = require(path.join(__dirname, '..', 'be', 'node_modules', 'pg'));

function loadEnv(p) {
  const env = { ...process.env };
  if (!fs.existsSync(p)) return env;
  fs.readFileSync(p, 'utf8').split(/\r?\n/).forEach((l) => {
    const m = l.match(/^\s*([^#=]+)=(.*)$/);
    if (m && env[m[1].trim()] === undefined) env[m[1].trim()] = m[2].trim();
  });
  return env;
}
const ENV = {
  ...loadEnv(path.join('D:', 'Cursor', 'Global', 'pancake', '.env')),
  ...loadEnv(path.join(__dirname, '..', 'be', '.env')),
};
const DRY = process.argv.includes('--dry');
const BASE = `https://pos.pages.fm/api/v1/shops/${ENV.PANCAKE_SHOP_ID}`;
const KHO_MAP = {
  'KHO THÁI LAN': 'KHO THÁI LAN',
  'KHO NHẬT BẢN CÓ VAT': 'KHO NHẬT BẢN',
  'KHO NHẬT BẢN KHÔNG VAT': 'KHO NHẬT BẢN KHÔNG VAT',
  'KHO MỸ': 'KHO MỸ',
};

async function apiGet(pathname, params = {}) {
  const u = new URL(`${BASE}/${pathname}`);
  u.searchParams.set('api_key', ENV.PANCAKE_API_KEY);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, String(v));
  for (let i = 1; ; i++) {
    try {
      const res = await fetch(u);
      if (!res.ok) throw new Error(`Pancake ${pathname} HTTP ${res.status}`);
      return await res.json();
    } catch (e) {
      if (i === 4) throw e;
      await new Promise((r) => setTimeout(r, 800 * i));
    }
  }
}

/** Mã gốc suy từ SKU — cùng quy tắc sync_dt_ton.js (giữ tiền tố TL-). */
function spuTuSku(sku) {
  let x = String(sku || '').toUpperCase().split('|')[0].trim();
  const tl = x.match(/^TL-\s*(.+)$/);
  if (tl) x = tl[1].trim();
  return (tl ? 'TL-' : '') + x.split('-')[0].trim();
}

(async () => {
  if (!ENV.PANCAKE_API_KEY || !ENV.PANCAKE_SHOP_ID) throw new Error('Thiếu PANCAKE_API_KEY / PANCAKE_SHOP_ID');
  if (!ENV.SUPABASE_DB_URL) throw new Error('Thiếu SUPABASE_DB_URL');

  const kho = {};
  for (const w of (await apiGet('warehouses')).data || []) {
    const k = KHO_MAP[String(w.name || '').trim()];
    if (k) kho[w.id] = k;
  }
  const gom = new Map();
  let tong = 1;
  for (let page = 1; page <= tong; page++) {
    const j = await apiGet('products/variations', { page, page_size: 1000 });
    tong = Number(j.total_pages) || 1;
    for (const v of j.data || []) {
      const sku = String(v.custom_id || v.display_id || '').trim().replace(/,+$/, '');
      if (!sku) continue;
      for (const w of v.variations_warehouses || []) {
        const k = kho[w.warehouse_id];
        if (!k) continue;
        const key = `${k}|${sku}`;
        const r = gom.get(key) || { kho: k, sku, ten: String(v.product?.name || '').trim() || null, ton: 0, ban: 0, cho: 0 };
        r.ton += Number(w.actual_remain_quantity) || 0;
        r.ban += Number(w.remain_quantity) || 0;
        r.cho += Number(w.waiting_quantity) || 0;
        gom.set(key, r);
      }
    }
  }
  const rows = [...gom.values()].filter((r) => r.ton || r.ban || r.cho);
  if (!rows.length || Object.keys(kho).length !== Object.keys(KHO_MAP).length) throw new Error('Pancake trả thiếu kho hoặc không có dòng nào — không ghi');

  const c = new Client({ connectionString: ENV.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false } });
  await c.connect();
  try {
    await c.query('BEGIN');
    await c.query("SET LOCAL statement_timeout = '60000'");
    await c.query(`CREATE TABLE IF NOT EXISTS global.fact_co_the_ban (
      ngay date NOT NULL,
      kho text NOT NULL,
      sku text NOT NULL,
      spu_key text NOT NULL,
      ten_pos text,
      ton_thuc_te numeric NOT NULL,
      co_the_ban numeric NOT NULL,
      khach_cho numeric NOT NULL,
      lay_luc timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (ngay, kho, sku)
    )`);
    await c.query('ALTER TABLE global.fact_co_the_ban ADD COLUMN IF NOT EXISTS ten_pos text');
    // Mã gốc theo bảng tồn (có mã gốc khai trên POS); SKU chưa từng có tồn thì suy từ SKU.
    const spu = new Map(
      (await c.query(`SELECT DISTINCT ON (sku) sku, spu_key FROM global.fact_ton_kho_moi_nhat ORDER BY sku, ngay DESC`)).rows.map(
        (r) => [r.sku, r.spu_key]
      )
    );
    const ngay = new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' }).slice(0, 10);
    await c.query('DELETE FROM global.fact_co_the_ban WHERE ngay = $1::date', [ngay]);
    await c.query(
      `INSERT INTO global.fact_co_the_ban (ngay, kho, sku, spu_key, ten_pos, ton_thuc_te, co_the_ban, khach_cho)
       SELECT $1::date, x.kho, x.sku, x.spu, x.ten, x.ton, x.ban, x.cho
       FROM jsonb_to_recordset($2::jsonb) AS x(kho text, sku text, spu text, ten text, ton numeric, ban numeric, cho numeric)`,
      [ngay, JSON.stringify(rows.map((r) => ({ ...r, spu: spu.get(r.sku) || spuTuSku(r.sku) })))]
    );
    const kq = await c.query(
      `SELECT kho, count(*)::int AS sku, sum(ton_thuc_te)::float AS ton, sum(co_the_ban)::float AS co_the_ban, sum(khach_cho)::float AS khach_cho
       FROM global.fact_co_the_ban WHERE ngay = $1::date GROUP BY kho ORDER BY kho`,
      [ngay]
    );
    console.log(`Có thể bán ${ngay}`);
    console.table(kq.rows);
    await c.query(DRY ? 'ROLLBACK' : 'COMMIT');
    if (DRY) console.log('CHẠY THỬ — không lưu');
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    await c.end();
  }
})().catch((e) => {
  console.error('LỖI:', String(e.message || e).replace(/api_key=[^&\s]+/g, 'api_key=***'));
  process.exit(1);
});
