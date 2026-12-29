/**
 * Nạp riêng global.fact_ma_trung_gian (mã trung gian lúc chốt + đã đổi sang mã nào) từ Pancake POS.
 * Dùng để nạp bù; hằng ngày bảng được ghi kèm trong scripts/sync_orders_funnel.js.
 *
 * Tiền quy VND theo đúng tỷ giá đơn đã có trong DB: gia_tri = giá trị gốc × (tong_sau_giam VND / tổng đơn gốc).
 *
 * Usage:
 *   node scripts/sync_ma_trung_gian.js 2026-09-01 2026-12-18          # ghi thẳng vào SUPABASE_DB_URL (be/.env)
 *   node scripts/sync_ma_trung_gian.js 2026-09-01 2026-12-18 --sql f  # chỉ xuất file SQL, không ghi DB
 */
const fs = require('fs');
const path = require('path');
const { maTrungGianLines, TABLE_DDL } = require('./lib/ma_trung_gian');

function loadEnv(p) {
  const env = {};
  if (!fs.existsSync(p)) return env;
  fs.readFileSync(p, 'utf8').split(/\r?\n/).forEach((l) => {
    const m = l.match(/^\s*([^#=]+)=(.*)$/);
    if (m) env[m[1].trim()] = m[2].trim();
  });
  return env;
}
const ENV = {
  // pancake/.env trước (chỉ lấy token Pancake), be/.env sau → SUPABASE_DB_URL luôn là DB của be/.env
  ...loadEnv(path.join('D:', 'Cursor', 'Global', 'pancake', '.env')),
  ...loadEnv(path.join(__dirname, '..', 'be', '.env')),
  ...process.env,
};
const SCHEMA = ENV.DB_SCHEMA || 'global';
const fq = (t) => `"${SCHEMA}"."${t}"`;
const BASE = `https://pos.pages.fm/api/v1/shops/${ENV.PANCAKE_SHOP_ID}`;
const KHO_MAP = {
  'KHO THÁI LAN': 'KHO THÁI LAN',
  'KHO NHẬT BẢN CÓ VAT': 'KHO NHẬT BẢN',
  'KHO NHẬT BẢN KHÔNG VAT': 'KHO NHẬT BẢN KHÔNG VAT',
  'KHO MỸ': 'KHO MỸ',
};

async function apiGet(p, params) {
  const u = new URL(`${BASE}/${p}`);
  u.searchParams.set('api_key', ENV.PANCAKE_API_KEY);
  for (const [k, v] of Object.entries(params || {})) u.searchParams.set(k, v);
  for (let i = 0; i < 5; i++) {
    try {
      const r = await fetch(u);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.json();
    } catch (e) {
      if (i === 4) throw e;
      await new Promise((res) => setTimeout(res, 1500 * (i + 1)));
    }
  }
}

const toVnDate = (iso) =>
  iso ? new Date(new Date(iso).getTime() + 7 * 3600e3).toISOString().slice(0, 10) : null;
const lit = (v) => (v == null ? 'NULL' : `'${String(v).replace(/'/g, "''")}'`);

async function main() {
  const from = process.argv[2] || '2026-09-01';
  const to = process.argv[3] || new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' }).slice(0, 10);
  const sqlIdx = process.argv.indexOf('--sql');
  const sqlFile = sqlIdx > 0 ? process.argv[sqlIdx + 1] : null;

  const wh = ((await apiGet('warehouses')).data || []).filter((w) => KHO_MAP[String(w.name || '').trim()]);
  const rows = [];
  const orderIds = new Set();
  for (const w of wh) {
    let page = 1;
    let tp = 1;
    do {
      const r = await apiGet('orders', {
        page_size: 100,
        page_number: page,
        start_date_time_iso: `${from}T00:00:00+07:00`,
        end_date_time_iso: `${to}T23:59:59+07:00`,
        warehouse_id: w.id,
      });
      tp = r.total_pages || 1;
      for (const o of r.data || []) {
        const oid = String(o.id);
        if (orderIds.has(oid)) continue;
        orderIds.add(oid);
        const totOrder = Number(o.total_price_after_sub_discount) || 0;
        for (const t of maTrungGianLines(o)) {
          rows.push({
            ...t,
            order_id: oid,
            ngay: toVnDate(o.inserted_at),
            kho: KHO_MAP[String(w.name).trim()],
            trang_thai: Number(o.status) || 0,
            tot_order: totOrder,
          });
        }
      }
      process.stdout.write(`\r${w.name} ${page}/${tp} đơn=${orderIds.size} dòng TG=${rows.length}   `);
      page++;
    } while (page <= tp);
    console.log('');
  }

  // Quy VND theo tỷ giá của chính đơn trong DB (tong_sau_giam VND ÷ tổng gốc POS)
  const stmts = [TABLE_DDL(fq) + ';'];
  const ids = [...orderIds];
  for (let i = 0; i < ids.length; i += 1000) {
    stmts.push(`DELETE FROM ${fq('fact_ma_trung_gian')} WHERE order_id IN (${ids.slice(i, i + 1000).map(lit).join(',')});`);
  }
  for (let i = 0; i < rows.length; i += 2000) {
    const vals = rows
      .slice(i, i + 2000)
      .map(
        (r) =>
          `(${[r.order_id, r.item_id].map(lit).join(',')},${lit(r.ngay)}::date,${lit(r.kho)},${r.trang_thai},${r.so_luong},${r.gia_tri_native},${r.tot_order},${r.da_doi},${lit(r.ngay_doi ? (/[zZ]|[+-]\d\d:?\d\d$/.test(r.ngay_doi) ? r.ngay_doi : r.ngay_doi + 'Z') : null)}::timestamptz,${lit(r.doi_sang)},${lit(r.doi_sang_sku)})`
      )
      .join(',\n');
    stmts.push(`WITH v(order_id,item_id,ngay,kho,trang_thai,so_luong,native,tot_order,da_doi,ngay_doi,doi_sang,doi_sang_sku) AS (VALUES
${vals}
), r AS (
  -- Tỷ giá của chính đơn trong DB (VND ÷ tiền gốc POS); đơn tổng 0 → tỷ giá bình quân của kho
  SELECT v.*, o.tong_sau_giam / nullif(v.tot_order, 0) AS rate
  FROM v LEFT JOIN ${fq('fact_don_hang_moi_nhat')} o ON o.order_id = v.order_id
), k AS (
  SELECT kho, sum(rate * tot_order) / nullif(sum(tot_order) FILTER (WHERE rate IS NOT NULL), 0) AS rate_kho
  FROM r WHERE rate > 0 GROUP BY kho
)
INSERT INTO ${fq('fact_ma_trung_gian')} (order_id,item_id,ngay,kho,trang_thai,so_luong,gia_tri,da_doi,ngay_doi,doi_sang,doi_sang_sku)
SELECT r.order_id, r.item_id, r.ngay, r.kho, r.trang_thai, r.so_luong,
       -- Dòng đã đổi mã mà giá gõ tạm > tổng đơn hiện tại → chặn ở tổng đơn (giá tạm nhập nhầm)
       CASE WHEN r.da_doi = 1 AND r.tot_order > 0 THEN least(r.native, r.tot_order) ELSE r.native END
         * coalesce(nullif(r.rate, 0), k.rate_kho, 0),
       r.da_doi, r.ngay_doi, r.doi_sang, r.doi_sang_sku
FROM r LEFT JOIN k ON k.kho = r.kho
ON CONFLICT (order_id, item_id) DO UPDATE SET ngay=EXCLUDED.ngay, kho=EXCLUDED.kho, trang_thai=EXCLUDED.trang_thai,
  so_luong=EXCLUDED.so_luong, gia_tri=EXCLUDED.gia_tri, da_doi=EXCLUDED.da_doi, ngay_doi=EXCLUDED.ngay_doi,
  doi_sang=EXCLUDED.doi_sang, doi_sang_sku=EXCLUDED.doi_sang_sku, cap_nhat=now();`);
  }

  const doi = rows.filter((r) => r.da_doi).length;
  console.log(`Dòng mã trung gian lúc chốt: ${rows.length} (đã đổi ${doi}, còn ${rows.length - doi})`);

  if (sqlFile) {
    fs.writeFileSync(sqlFile, stmts.join('\n\n') + '\n');
    console.log('Đã xuất SQL:', sqlFile, `(${stmts.length} lệnh)`);
    return;
  }
  if (!ENV.SUPABASE_DB_URL) throw new Error('Thiếu SUPABASE_DB_URL');
  const { Client } = require(path.join(__dirname, '..', 'be', 'node_modules', 'pg'));
  console.log('Ghi vào project:', (ENV.SUPABASE_DB_URL.match(/postgres\.([a-z0-9]+)/) || [])[1] || '?');
  const c = new Client({ connectionString: ENV.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false } });
  await c.connect();
  try {
    for (const s of stmts) await c.query(s);
    console.log('Đã ghi', fq('fact_ma_trung_gian'));
  } finally {
    await c.end();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
