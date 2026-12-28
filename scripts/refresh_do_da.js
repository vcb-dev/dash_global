#!/usr/bin/env node
/**
 * Làm mới thị trường Đồ da (schema do_da) từ dữ liệu Sapo vừa nạp vào `vietnam`.
 * Chạy SAU mọi bước nạp Việt Nam, trước chot_ky_ton_xau.js:  node scripts/refresh_do_da.js
 * Chưa có schema thì bỏ qua (tạo bằng scripts/migrate_do_da.js --ghi).
 */
const fs = require('fs');
const path = require('path');
const { Client } = require(path.join(__dirname, '..', 'be', 'node_modules', 'pg'));
const { MATVIEW } = require('./migrate_do_da');

const url =
  process.env.SUPABASE_DB_URL ||
  fs.readFileSync(path.join(__dirname, '..', 'be', '.env'), 'utf8').match(/^\s*SUPABASE_DB_URL\s*=\s*(.+)\s*$/m)[1].trim();

(async () => {
  const c = new Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
  await c.connect();
  try {
    if (!(await c.query(`SELECT to_regclass('do_da.fact_order') AS t`)).rows[0].t) {
      console.warn('[do_da] chưa có schema do_da, bỏ qua.');
      return;
    }
    const t0 = Date.now();
    await c.query('BEGIN'); // cả bộ đổi cùng lúc, web không đọc phải số nửa cũ nửa mới
    await c.query("SET LOCAL statement_timeout = '300000'");
    for (const m of MATVIEW) await c.query(`REFRESH MATERIALIZED VIEW do_da.${m}`);
    await c.query('COMMIT');
    for (const m of MATVIEW) await c.query(`ANALYZE do_da.${m}`);
    const r = await c.query('SELECT count(*)::int AS don, max(ngay)::text AS den FROM do_da.fact_don_hang_moi_nhat');
    console.log(`[do_da] làm mới xong (${((Date.now() - t0) / 1000).toFixed(1)}s): ${r.rows[0].don} đơn, đến ${r.rows[0].den}`);
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    await c.end();
  }
})().catch((e) => { console.error('[do_da] Lỗi:', e.message); process.exit(1); });
