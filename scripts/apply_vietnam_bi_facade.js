/**
 * Đổi tên lớp Vietnam: mv cache + view fact_ton_kho, dim_spu, ... cho PBI.
 * node scripts/apply_vietnam_bi_facade.js
 */
const fs = require('fs');
const path = require('path');
const { Client } = require(path.join(__dirname, '..', 'be', 'node_modules', 'pg'));

const env = {};
fs.readFileSync(path.join(__dirname, '..', 'be', '.env'), 'utf8').split(/\r?\n/).forEach((l) => {
  const m = l.match(/^\s*([^#=]+)=(.*)$/);
  if (m) env[m[1].trim()] = m[2].trim();
});

const sql = fs.readFileSync(path.join(__dirname, 'apply_vietnam_bi_facade.sql'), 'utf8');

(async () => {
  const c = new Client({ connectionString: env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false } });
  await c.connect();
  await c.query(sql);
  const r = await c.query(`
    SELECT c.relname, CASE c.relkind WHEN 'v' THEN 'view' WHEN 'm' THEN 'matview' END AS kind
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='vietnam'
      AND (c.relname IN (
        'fact_ton_kho','fact_doanh_thu','dim_spu','fact_don_hang','fact_don_hang_ct',
        'fact_ton_kho_moi_nhat','mv_fact_ton_kho','mv_dim_spu'
      ) OR c.relname LIKE 'mv_%')
    ORDER BY kind, relname`);
  console.table(r.rows);
  await c.end();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});