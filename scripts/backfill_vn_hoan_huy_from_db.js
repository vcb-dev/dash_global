#!/usr/bin/env node
/** Một lần: ngay_huy từ cancelled_at; ngày hoàn cần sync Sapo (modified_on). */
const path = require('path');
const fs = require('fs');
const { Client } = require(path.join(__dirname, '..', 'be', 'node_modules', 'pg'));

function loadEnv() {
  const out = {};
  for (const p of [
    path.join(__dirname, '..', 'be', '.env'),
    path.join(__dirname, '..', '..', 'Việt Nam', '.env'),
  ]) {
    if (!fs.existsSync(p)) continue;
    fs.readFileSync(p, 'utf8')
      .split(/\r?\n/)
      .forEach((l) => {
        const m = l.match(/^\s*([^#=]+)=(.*)$/);
        if (m) out[m[1].trim()] = m[2].trim();
      });
  }
  return out;
}

const URL =
  loadEnv().SUPABASE_DB_URL ||
  (loadEnv().SUPABASE_POOL_URL || '').replace(':6543/', ':5432/');

(async () => {
  const c = new Client({ connectionString: URL, ssl: { rejectUnauthorized: false } });
  await c.connect();
  await c.query(`
    ALTER TABLE vietnam.fact_order ADD COLUMN IF NOT EXISTS ngay_huy date;
    ALTER TABLE vietnam.fact_order ADD COLUMN IF NOT EXISTS ngay_hoan date;
    ALTER TABLE vietnam.fact_order ADD COLUMN IF NOT EXISTS ngay_hoan_1p date;
  `);
  const r = await c.query(`
    UPDATE vietnam.fact_order SET ngay_huy = (cancelled_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date
    WHERE cancelled_at IS NOT NULL AND ngay_huy IS NULL`);
  console.log('ngay_huy from cancelled_at', r.rowCount);
  await c.query('REFRESH MATERIALIZED VIEW vietnam.mv_fact_don_hang');
  await c.end();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});