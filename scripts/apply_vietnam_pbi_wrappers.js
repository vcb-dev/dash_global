/**
 * Tạo view *_pbi cho Power BI (matview không hiện trong Navigator).
 * node scripts/apply_vietnam_pbi_wrappers.js
 */
const fs = require('fs');
const path = require('path');
const { Client } = require(path.join(__dirname, '..', 'be', 'node_modules', 'pg'));

const env = {};
fs.readFileSync(path.join(__dirname, '..', 'be', '.env'), 'utf8').split(/\r?\n/).forEach((l) => {
  const m = l.match(/^\s*([^#=]+)=(.*)$/);
  if (m) env[m[1].trim()] = m[2].trim();
});

const sql = fs.readFileSync(path.join(__dirname, 'apply_vietnam_pbi_wrappers.sql'), 'utf8');

(async () => {
  const c = new Client({ connectionString: env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false } });
  await c.connect();
  await c.query(sql);
  const r = await c.query(`
    SELECT c.relname, CASE c.relkind WHEN 'v' THEN 'view' WHEN 'm' THEN 'matview' END AS kind
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='vietnam' AND c.relname LIKE '%_pbi'
    ORDER BY 1`);
  console.log('vietnam *_pbi:', r.rows);
  await c.end();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});