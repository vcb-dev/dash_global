#!/usr/bin/env node
// scripts/apply_vietnam_views.js — chạy 1 lần để apply scripts/vietnam_setup_views.sql
// Dùng pool của BE (SUPABASE_POOL_URL / SUPABASE_DB_URL trong be/.env).

const fs = require('fs');
const path = require('path');
const { Client } = require('pg');

function loadEnv() {
  const p = path.join(__dirname, '..', 'be', '.env');
  if (!fs.existsSync(p)) return;
  fs.readFileSync(p, 'utf8').split(/\r?\n/).forEach((l) => {
    const m = l.match(/^\s*([^#=]+)=(.*)$/);
    if (m && process.env[m[1].trim()] === undefined) process.env[m[1].trim()] = m[2].trim();
  });
}
loadEnv();

// DDL cần session liên tục → dùng session pooler (5432), không phải transaction pooler.
const URL = process.env.SUPABASE_DB_URL ||
            (process.env.SUPABASE_POOL_URL || '').replace(':6543/', ':5432/');
if (!URL) { console.error('Thiếu SUPABASE_DB_URL / SUPABASE_POOL_URL'); process.exit(1); }

const sqlPath = path.join(__dirname, 'vietnam_setup_views.sql');
const sql = fs.readFileSync(sqlPath, 'utf8');

(async () => {
  // dùng Client (không phải pool) để DDL chạy 1 session
  const c = new Client({ connectionString: URL, ssl: { rejectUnauthorized: false } });
  await c.connect();
  try {
    console.log('[vietnam] apply', sqlPath, '- size', sql.length, 'bytes');
    await c.query('BEGIN');
    await c.query("SET LOCAL statement_timeout = '600000'");
    await c.query("SET LOCAL lock_timeout = '30000'");
    await c.query(sql);
    await c.query('COMMIT');
    console.log('[vietnam] OK');
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    console.error('[vietnam] FAIL:', e.message);
    process.exitCode = 1;
  } finally {
    await c.end();
  }
})();
