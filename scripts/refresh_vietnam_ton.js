#!/usr/bin/env node
/** REFRESH tồn VN sau sync inventory / XNT. */
const fs = require('fs');
const path = require('path');
const { Client } = require(path.join(__dirname, '..', 'be', 'node_modules', 'pg'));
const { refreshVietnamTonStack } = require('./lib/refresh_vietnam_matviews');

const env = {};
const envPath = path.join(__dirname, '..', 'be', '.env');
(fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8') : '').split(/\r?\n/).forEach((l) => {
  const m = l.match(/^\s*([^#=]+)=(.*)$/);
  if (m) env[m[1].trim()] = m[2].trim();
});

(async () => {
  const c = new Client({ connectionString: process.env.SUPABASE_DB_URL || env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false } });
  await c.connect();
  try {
    await refreshVietnamTonStack(c);
    const r = await c.query(`
      SELECT max(ngay)::text AS max_ngay,
             (SELECT max(snapshot_date)::text FROM vietnam.fact_inventory) AS max_inv
      FROM vietnam.fact_ton_kho_moi_nhat`);
    console.log('asOf', r.rows[0]);
  } finally {
    await c.end();
  }
})().catch((e) => {
  console.error(e.message || e);
  process.exit(1);
});