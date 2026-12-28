#!/usr/bin/env node
/**
 * Tự chốt snapshot tồn xấu theo KỲ (đầu tháng = ngày 1, giữa tháng = ngày 15, cuối tháng = ngày cuối)
 * cho global + vietnam + do_da. Kỳ nào trong 45 ngày gần nhất đã có tồn (fact_ton_kho_moi_nhat) mà chưa
 * có snapshot_ton_xau thì gọi chot_snapshot_ton_xau_kho.js cho ngày đó. Kỳ đã chốt thì giữ nguyên.
 *
 *   node scripts/chot_ky_ton_xau.js            # cả 2 schema
 *   DB_SCHEMA=global node scripts/chot_ky_ton_xau.js
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { Client } = require(path.join(__dirname, '..', 'be', 'node_modules', 'pg'));

function dbUrl() {
  if (process.env.SUPABASE_DB_URL) return process.env.SUPABASE_DB_URL;
  const p = path.join(__dirname, '..', 'be', '.env');
  if (!fs.existsSync(p)) return null;
  const m = fs.readFileSync(p, 'utf8').match(/^\s*SUPABASE_DB_URL\s*=\s*(.+)\s*$/m);
  return m ? m[1].trim() : null;
}

function ymd(d) {
  return d.toISOString().slice(0, 10);
}

/** Các ngày kỳ (1, 15, cuối tháng) trong [from, to]. */
function kyDates(from, to) {
  const out = [];
  const d = new Date(`${from}T12:00:00Z`);
  const end = new Date(`${to}T12:00:00Z`);
  for (; d <= end; d.setUTCDate(d.getUTCDate() + 1)) {
    const next = new Date(d);
    next.setUTCDate(d.getUTCDate() + 1);
    const day = d.getUTCDate();
    if (day === 1 || day === 15 || next.getUTCDate() === 1) out.push(ymd(d));
  }
  return out;
}

async function main() {
  const url = dbUrl();
  if (!url) throw new Error('Thiếu SUPABASE_DB_URL');
  const schemas = process.env.DB_SCHEMA ? [process.env.DB_SCHEMA] : ['global', 'vietnam', 'do_da'];
  const client = new Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
  await client.connect();
  const todo = [];
  try {
    for (const s of schemas) {
      const inv = await client.query(
        `SELECT DISTINCT ngay::text AS d FROM "${s}"."fact_ton_kho_moi_nhat"
         WHERE ngay >= current_date - 45`
      );
      const have = new Set(inv.rows.map((r) => r.d));
      const saved = await client.query(
        `SELECT DISTINCT ngay_snapshot::text AS d FROM "${s}"."snapshot_ton_xau"
         WHERE ngay_snapshot >= current_date - 45`
      );
      const done = new Set(saved.rows.map((r) => r.d));
      const from = ymd(new Date(Date.now() - 45 * 86400000));
      const to = ymd(new Date());
      for (const d of kyDates(from, to)) {
        if (have.has(d) && !done.has(d)) todo.push([s, d]);
      }
    }
  } finally {
    await client.end();
  }
  if (!todo.length) {
    console.log('[chot_ky] Không có kỳ nào cần chốt.');
    return;
  }
  let fail = 0;
  for (const [s, d] of todo) {
    console.log(`[chot_ky] ${s} ${d}`);
    const r = spawnSync('node', [path.join(__dirname, 'chot_snapshot_ton_xau_kho.js'), d], {
      stdio: 'inherit',
      env: { ...process.env, DB_SCHEMA: s },
    });
    if (r.status !== 0) fail++;
  }
  if (fail) process.exit(1);
}

main().catch((e) => {
  console.error('[chot_ky] Lỗi:', e.message);
  process.exit(1);
});
