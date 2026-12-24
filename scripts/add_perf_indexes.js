#!/usr/bin/env node
/**
 * Index tối ưu tốc độ render (idempotent, CREATE ... IF NOT EXISTS).
 *
 * AN TOÀN: chỉ THÊM index — không đổi dữ liệu, không đổi số liệu. Index sống qua
 * REFRESH MATERIALIZED VIEW, chỉ mất nếu matview bị DROP/tạo lại; vì vậy script
 * này chạy đầu run_all.js để luôn đảm bảo có index.
 *
 * Vấn đề gốc: vietnam.dim_spu (matview, 11.5k dòng) KHÔNG có index spu_key, mà bị
 * JOIN ở hầu hết query -> mỗi request hash/quét toàn bộ dim_spu. Nhiều người vào
 * cùng lúc -> CPU nghẽn chồng -> trang đợi rất lâu. Thêm index -> join rẻ.
 *
 * Chạy tay: node scripts/add_perf_indexes.js
 */
const fs = require('fs');
const path = require('path');
const { Client } = require(path.join(__dirname, '..', 'be', 'node_modules', 'pg'));

function loadEnv() {
  const env = { ...process.env };
  if (!env.SUPABASE_DB_URL) {
    try {
      fs.readFileSync(path.join(__dirname, '..', 'be', '.env'), 'utf8')
        .split(/\r?\n/)
        .forEach((l) => {
          const m = l.match(/^\s*([^#=]+)=(.*)$/);
          if (m && !env[m[1].trim()]) env[m[1].trim()] = m[2].trim();
        });
    } catch (_) {}
  }
  return env;
}

// [tên index, schema, relation, cột/biểu-thức, unique?]
const INDEXES = [
  ['vn_dim_spu_spu', 'vietnam', 'dim_spu', 'spu_key', true],
  ['vn_mv_fdh_order', 'vietnam', 'mv_fact_don_hang', 'order_id', false],
  ['vn_mv_fdh_ngay', 'vietnam', 'mv_fact_don_hang', 'ngay', false],
  // index hàm cho JOIN dim_customer theo OR (customer_key::text / btrim(phone))
  // — bỏ qua quét 74k dòng ở màn Phân tích DT (101s -> ~5s).
  ['vn_dim_cust_phone_trim', 'vietnam', 'dim_customer', 'btrim(phone)', false],
  ['vn_dim_cust_ckey_text', 'vietnam', 'dim_customer', '(customer_key::text)', false],
  // Tồn 1 ngày JOIN dim_spu: chỉ có index lẻ (ngay), (spu_key) → planner lặp ~11k lần BitmapAnd (Tổng quan/Tồn kho 1,5–3,6s).
  ['vn_mv_ftk_ngay_spu', 'vietnam', 'mv_fact_ton_kho', 'ngay, spu_key', false],
  // Phễu: đơn xuất / thành công trong kỳ — không có index nên quét hết ~197k dòng đơn chi tiết mỗi lần.
  ['vn_mv_fdh_ngay_xuat', 'vietnam', 'mv_fact_don_hang', 'ngay_xuat', false],
  ['vn_mv_fdh_ngay_tc', 'vietnam', 'mv_fact_don_hang', 'ngay_thanh_cong', false],
];

async function relExists(c, schema, rel) {
  const r = await c.query(
    `SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = $1 AND c.relname = $2 AND c.relkind IN ('r', 'm')`,
    [schema, rel]
  );
  return r.rowCount > 0;
}

(async () => {
  const env = loadEnv();
  if (!env.SUPABASE_DB_URL) { console.error('[idx] thiếu SUPABASE_DB_URL'); process.exit(1); }
  const c = new Client({ connectionString: env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false } });
  await c.connect();
  try {
    await c.query("SET statement_timeout = '600000'");
    for (const [name, schema, rel, col, uniq] of INDEXES) {
      if (!(await relExists(c, schema, rel))) {
        console.warn(`[idx] ⚠ ${schema}.${rel} chưa có — bỏ qua ${name}`);
        continue;
      }
      const target = `"${schema}"."${rel}" (${col})`;
      const t = Date.now();
      try {
        // Index thường: CONCURRENTLY — không chặn REFRESH/đọc trong lúc tạo.
        await c.query(`CREATE ${uniq ? 'UNIQUE INDEX' : 'INDEX CONCURRENTLY'} IF NOT EXISTS ${name} ON ${target}`);
      } catch (e) {
        // UNIQUE thất bại (trùng) -> tạo index thường
        if (uniq) await c.query(`CREATE INDEX IF NOT EXISTS ${name} ON ${target}`);
        else throw e;
      }
      console.log(`[idx] OK ${name} ON ${schema}.${rel}(${col}) (${Date.now() - t}ms)`);
    }
    // cập nhật thống kê cho planner
    const rels = [...new Set(INDEXES.map((x) => `${x[1]}.${x[2]}`))];
    for (const r of rels) {
      const [schema, rel] = r.split('.');
      if (await relExists(c, schema, rel)) await c.query(`ANALYZE "${schema}"."${rel}"`);
    }
    console.log('[idx] xong');
  } finally {
    await c.end();
  }
})().catch((e) => { console.error('[idx]', e.message || e); process.exit(1); });
