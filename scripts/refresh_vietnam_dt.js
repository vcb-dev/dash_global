#!/usr/bin/env node
/** REFRESH matview doanh thu VN từ fact_order_line (sau sync orders). */
const fs = require('fs');
const path = require('path');
const { Client } = require(path.join(__dirname, '..', 'be', 'node_modules', 'pg'));

function loadEnv() {
  const p = path.join(__dirname, '..', 'be', '.env');
  const e = { ...process.env };
  if (!fs.existsSync(p)) return e;
  fs.readFileSync(p, 'utf8').split(/\r?\n/).forEach((l) => {
    const m = l.match(/^\s*([^#=]+)=(.*)$/);
    if (m && e[m[1].trim()] === undefined) e[m[1].trim()] = m[2].trim();
  });
  return e;
}

(async () => {
  const env = loadEnv();
  if (!env.SUPABASE_DB_URL) throw new Error('Thiếu SUPABASE_DB_URL');
  const c = new Client({ connectionString: env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false } });
  await c.connect();
  try {
    await c.query("SET statement_timeout = '900000'");
    const before = await c.query(
      `SELECT (SELECT max(ngay)::text FROM vietnam.fact_doanh_thu_moi_nhat) AS max_dt,
              (SELECT max(date_key)::text FROM vietnam.fact_order_line) AS max_line`
    );
    console.log('before', before.rows[0]);
    console.log('REFRESH fact_doanh_thu_tat_ca …');
    await c.query('REFRESH MATERIALIZED VIEW vietnam.mv_fact_doanh_thu_raw');
    console.log('REFRESH fact_doanh_thu_moi_nhat …');
    const after = await c.query(
      `SELECT max(ngay)::text AS max_dt,
              count(DISTINCT ngay)::int AS distinct_days
       FROM vietnam.fact_doanh_thu_moi_nhat
       WHERE ngay >= date_trunc('month', current_date)`
    );
    console.log('after', after.rows[0]);
  } finally {
    await c.end();
  }
})().catch((e) => {
  console.error(e.message || e);
  process.exit(1);
});