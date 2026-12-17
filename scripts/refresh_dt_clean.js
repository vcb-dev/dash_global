#!/usr/bin/env node
/**
 * REFRESH + ANALYZE matview mv_order_dt_clean (DT sạch gộp sẵn theo đơn) cho cả
 * 2 schema. Chạy CUỐI pipeline sau khi mọi fact đơn hàng đã nạp.
 *
 * AN TOÀN: chỉ đụng matview phụ (suy từ fact_don_hang_ct_moi_nhat + dim_spu),
 * KHÔNG ghi gì vào bảng nguồn. Nếu matview chưa tồn tại thì chỉ cảnh báo, không lỗi.
 *
 * QUAN TRỌNG: matview này PHẢI được refresh mỗi lần sync đơn, nếu không đơn mới
 * sẽ thiếu trong matview và dashboard tính dt_clean sai (lấy nguyên tong_sau_giam).
 * Vì vậy bước này nằm cuối run_all.js. Chạy tay sau sync thủ công:
 *   node scripts/refresh_dt_clean.js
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

(async () => {
  const env = loadEnv();
  if (!env.SUPABASE_DB_URL) {
    console.error('[dt_clean] thiếu SUPABASE_DB_URL');
    process.exit(1);
  }
  const c = new Client({ connectionString: env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false } });
  await c.connect();
  try {
    await c.query("SET statement_timeout = '600000'");
    for (const schema of ['global', 'vietnam']) {
      const mv = `"${schema}".mv_order_dt_clean`;
      const ex = await c.query(
        `SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = $1 AND c.relname = 'mv_order_dt_clean' AND c.relkind = 'm'`,
        [schema]
      );
      if (!ex.rowCount) {
        console.warn(`[dt_clean] ⚠ ${mv} chưa tồn tại — bỏ qua (cần tạo 1 lần bằng DDL mvOrderDtCleanDDL).`);
        continue;
      }
      const t = Date.now();
      await c.query(`REFRESH MATERIALIZED VIEW ${mv}`);
      await c.query(`ANALYZE ${mv}`);
      console.log(`[dt_clean] REFRESH+ANALYZE ${mv} OK (${((Date.now() - t) / 1000).toFixed(1)}s)`);
    }
  } finally {
    await c.end();
  }
})().catch((e) => {
  console.error('[dt_clean]', e.message || e);
  process.exit(1);
});
