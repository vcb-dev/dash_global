#!/usr/bin/env node
/**
 * Đẩy 6 file dữ liệu phụ trong be/.cache lên bảng global.dash_tep để web thật đọc (be/lib/tepDuLieu.js).
 * Chỉ ghi bảng này, chỉ ghi khi file ở máy mới hơn. Chạy sau các bước nap_*.js: node scripts/day_tep_len_db.js
 */
const fs = require('fs');
const path = require('path');
const { createRequire } = require('module');
if (!fs.existsSync(path.join(__dirname, '..', 'be', 'lib', 'tepDuLieu.js'))) {
  console.log('[dash-tep] không có be/lib ở đây, bỏ qua');
  process.exit(0);
}
const { Client } = createRequire(path.join(__dirname, '..', 'be', 'package.json'))('pg');
const { TEP, duongDan } = require('../be/lib/tepDuLieu');
const url = process.env.SUPABASE_DB_URL ||
  fs.readFileSync(path.join(__dirname, '..', 'be', '.env'), 'utf8').match(/^\s*SUPABASE_DB_URL\s*=\s*(.+)\s*$/m)[1].trim();

(async () => {
  const c = new Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
  await c.connect();
  try {
    await c.query('BEGIN');
    await c.query("SET LOCAL statement_timeout = '60000'");
    await c.query(`CREATE TABLE IF NOT EXISTS global.dash_tep (
      ten text PRIMARY KEY, luc timestamptz NOT NULL, noi_dung jsonb NOT NULL, cap_nhat timestamptz NOT NULL DEFAULT now())`);
    for (const ten of TEP) {
      if (!fs.existsSync(duongDan(ten))) { console.warn(`[dash-tep] thiếu file ${ten}, giữ bản cũ trong bảng`); continue; }
      const chu = fs.readFileSync(duongDan(ten), 'utf8');
      const r = await c.query(`INSERT INTO global.dash_tep AS t (ten, luc, noi_dung) VALUES ($1, $2, $3)
        ON CONFLICT (ten) DO UPDATE SET luc = excluded.luc, noi_dung = excluded.noi_dung, cap_nhat = now() WHERE excluded.luc > t.luc`,
      [ten, JSON.parse(chu).luc, chu]);
      console.log(`[dash-tep] ${ten}: ${r.rowCount ? 'đã đẩy' : 'không đổi'}`);
    }
    await c.query('COMMIT');
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    await c.end();
  }
})().catch((e) => { console.error('[dash-tep] Lỗi:', e.message); process.exit(1); });
