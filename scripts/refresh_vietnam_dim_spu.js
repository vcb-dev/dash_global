#!/usr/bin/env node
const fs = require('fs');
const path = require('path');
const { Client } = require(path.join(__dirname, '..', 'be', 'node_modules', 'pg'));

function loadEnv() {
  const e = { ...process.env };
  const p = path.join(__dirname, '..', 'be', '.env');
  if (fs.existsSync(p)) {
    fs.readFileSync(p, 'utf8').split(/\r?\n/).forEach((l) => {
      const m = l.match(/^\s*([^#=]+)=(.*)$/);
      if (m && e[m[1].trim()] === undefined) e[m[1].trim()] = m[2].trim();
    });
  }
  return e;
}

(async () => {
  const env = loadEnv();
  const c = new Client({ connectionString: env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false } });
  await c.connect();
  try {
    await c.query("SET statement_timeout = '600000'");
    console.log('REFRESH vietnam.dim_spu …');
    await c.query('REFRESH MATERIALIZED VIEW vietnam.mv_dim_spu');
    const r = await c.query(
      `SELECT ma_cu_moi, count(*)::int n FROM vietnam.dim_spu GROUP BY 1 ORDER BY 1`
    );
    console.log('ma_cu_moi counts:', r.rows);
  } finally {
    await c.end();
  }
})().catch((e) => {
  console.error(e.message || e);
  process.exit(1);
});