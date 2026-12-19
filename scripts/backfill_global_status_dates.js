/**
 * Bổ sung ngay_huy / ngay_hoan / ngay_hoan_1p cho batch đơn moi_nhat (không sync lại full).
 * Gọi Pancake orders/{id} + status_history.
 *
 * Usage: node scripts/backfill_global_status_dates.js
 */
const path = require('path');
const fs = require('fs');
const { Client } = require(path.join(__dirname, '..', 'be', 'node_modules', 'pg'));

function loadEnv(p) {
  const env = { ...process.env };
  if (!fs.existsSync(p)) return env;
  fs.readFileSync(p, 'utf8')
    .split(/\r?\n/)
    .forEach((l) => {
      const m = l.match(/^\s*([^#=]+)=(.*)$/);
      if (m && env[m[1].trim()] === undefined) env[m[1].trim()] = m[2].trim();
    });
  return env;
}

const ENV = {
  // pancake/.env trước (token Pancake), be/.env sau → SUPABASE_DB_URL luôn là DB của be/.env (hvh)
  ...loadEnv(path.join('D:', 'Cursor', 'Global', 'pancake', '.env')),
  ...loadEnv(path.join(__dirname, '..', 'be', '.env')),
};
const SCHEMA = ENV.DB_SCHEMA || 'global';
const API_KEY = ENV.PANCAKE_API_KEY;
const SHOP_ID = ENV.PANCAKE_SHOP_ID;
const BASE = `https://pos.pages.fm/api/v1/shops/${SHOP_ID}`;
const fq = (t) => `"${SCHEMA}"."${t}"`;

const STATUS_HOAN = 5;
const STATUS_HUY = 6;
const STATUS_HOAN_1P = 15;

function toVnDate(iso) {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const vn = new Date(d.getTime() + 7 * 3600 * 1000);
  return vn.toISOString().slice(0, 10);
}

function lastStatusAt(history, want) {
  const arr = Array.isArray(history) ? history : history ? [history] : [];
  let best = null;
  for (const h of arr) {
    const st = Number(h.status);
    const ok = typeof want === 'number' ? st === want : want.has(st);
    if (!ok) continue;
    const t = h.updated_at || null;
    if (!t) continue;
    if (!best || String(t) > String(best)) best = t;
  }
  return toVnDate(best);
}

async function apiGet(pathname) {
  const u = new URL(`${BASE}/${pathname}`);
  u.searchParams.set('api_key', API_KEY);
  const res = await fetch(u);
  if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
  return res.json();
}

async function main() {
  if (!API_KEY || !SHOP_ID) throw new Error('Thiếu PANCAKE_API_KEY / PANCAKE_SHOP_ID');
  if (SCHEMA !== 'global') throw new Error('Chỉ schema global');

  const c = new Client({ connectionString: ENV.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false } });
  await c.connect();
  await c.query(`ALTER TABLE ${fq('fact_don_hang')} ADD COLUMN IF NOT EXISTS ngay_hoan date`);
  await c.query(`ALTER TABLE ${fq('fact_don_hang')} ADD COLUMN IF NOT EXISTS ngay_huy date`);
  await c.query(`ALTER TABLE ${fq('fact_don_hang')} ADD COLUMN IF NOT EXISTS ngay_hoan_1p date`);

  const lan = (
    await c.query(
      `SELECT max(lan_tai) AS lan FROM ${fq('lich_su_nap')} WHERE bang = 'fact_don_hang'`
    )
  ).rows[0]?.lan;
  if (!lan) throw new Error('Không có batch fact_don_hang');

  const rows = (
    await c.query(
      `SELECT order_id, trang_thai_ten FROM ${fq('fact_don_hang')}
       WHERE lan_tai = $1
         AND trang_thai_ten IN ('canceled','returned','part_returned')`,
      [lan]
    )
  ).rows;
  console.log(`Backfill ${rows.length} đơn (lan_tai=${lan})`);

  let n = 0;
  for (const r of rows) {
    const data = await apiGet(`orders/${r.order_id}`);
    const o = data?.data || data;
    if (!o) continue;
    const ngay_hoan = lastStatusAt(o.status_history, STATUS_HOAN);
    const ngay_huy = lastStatusAt(o.status_history, STATUS_HUY);
    const ngay_hoan_1p = lastStatusAt(o.status_history, STATUS_HOAN_1P);
    await c.query(
      `UPDATE ${fq('fact_don_hang')}
       SET ngay_hoan = $1, ngay_huy = $2, ngay_hoan_1p = $3
       WHERE lan_tai = $4 AND order_id = $5`,
      [ngay_hoan, ngay_huy, ngay_hoan_1p, lan, r.order_id]
    );
    n += 1;
    if (n % 50 === 0) process.stdout.write(`\r  ${n}/${rows.length}   `);
    await new Promise((res) => setTimeout(res, 120));
  }
  console.log(`\nOK updated ${n}`);

  await c.query(`
    CREATE OR REPLACE VIEW ${fq('fact_don_hang_moi_nhat')} AS
    SELECT f.* FROM ${fq('fact_don_hang')} f
    WHERE f.lan_tai = (SELECT max(l.lan_tai) FROM ${fq('lich_su_nap')} l WHERE l.bang = 'fact_don_hang')`);

  const chk = await c.query(
    `SELECT kho,
       count(*) FILTER (WHERE trang_thai_ten='returned' AND ngay_hoan BETWEEN '2026-11-01' AND '2026-11-30')::int AS hoan,
       count(*) FILTER (WHERE trang_thai_ten='canceled' AND ngay_huy BETWEEN '2026-11-01' AND '2026-11-30')::int AS huy
     FROM ${fq('fact_don_hang_moi_nhat')}
     WHERE kho = 'KHO THÁI LAN'
     GROUP BY 1`
  );
  console.log('Nov KHO THÁI (sau backfill)', chk.rows);
  await c.end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});