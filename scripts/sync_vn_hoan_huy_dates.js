#!/usr/bin/env node
/**
 * Sapo VN: ngày hủy/hoàn theo modified_on / cancelled_on (không theo ngày chốt).
 * Kéo orders đổi TT trong kỳ → cập nhật fact_order → refresh fact_don_hang_moi_nhat.
 *
 * Usage:
 *   node scripts/sync_vn_hoan_huy_dates.js
 *   node scripts/sync_vn_hoan_huy_dates.js 2026-12-01 2026-12-08
 */
const path = require('path');
const { Client } = require(path.join(__dirname, '..', 'be', 'node_modules', 'pg'));
const {
  loadSapoEnv,
  fetchOrdersByModified,
  hoanHuyDatesFromOrder,
} = require('./sapo_util');

function parseArgs() {
  const dates = process.argv.slice(2).filter((a) => /^\d{4}-\d{2}-\d{2}$/.test(a));
  const to = dates[1] || new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' }).slice(0, 10);
  const from =
    dates[0] ||
    (() => {
      const d = new Date(`${to}T12:00:00+07:00`);
      d.setDate(d.getDate() - 60);
      return d.toLocaleString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' }).slice(0, 10);
    })();
  return { from, to };
}

(async () => {
  const { from, to } = parseArgs();
  const { DB_URL, auth, base } = loadSapoEnv();
  const modifiedMin = `${from}T00:00:00Z`;
  const modifiedMax = `${to}T23:59:59Z`;

  console.log(`[sapo] hủy/hoàn dates: modified_on ${from} → ${to}`);
  const orders = await fetchOrdersByModified(base, auth, modifiedMin, modifiedMax, (p, n) => {
    if (p % 5 === 0) console.log(`  page ${p}, orders ${n}`);
  });
  console.log(`[sapo] fetched ${orders.length} orders (modified trong kỳ)`);

  const rows = [];
  for (const o of orders) {
    const hh = hoanHuyDatesFromOrder(o);
  if (!hh.ngay_huy && !hh.ngay_hoan && !hh.ngay_hoan_1p) continue;
    rows.push({
      order_key: Number(o.id),
      ngay_huy: hh.ngay_huy,
      ngay_hoan: hh.ngay_hoan,
      ngay_hoan_1p: hh.ngay_hoan_1p,
      financial_status: o.financial_status || null,
    });
  }
  console.log(`[sapo] orders có hủy/hoàn dates: ${rows.length}`);

  const c = new Client({ connectionString: DB_URL, ssl: { rejectUnauthorized: false } });
  await c.connect();
  try {
    await c.query("SET statement_timeout = '600000'");
    await c.query(`
      ALTER TABLE vietnam.fact_order ADD COLUMN IF NOT EXISTS ngay_huy date;
      ALTER TABLE vietnam.fact_order ADD COLUMN IF NOT EXISTS ngay_hoan date;
      ALTER TABLE vietnam.fact_order ADD COLUMN IF NOT EXISTS ngay_hoan_1p date;
    `);

    let updated = 0;
    const BATCH = 400;
    for (let i = 0; i < rows.length; i += BATCH) {
      const chunk = rows.slice(i, i + BATCH);
      const res = await c.query(
        `
        UPDATE vietnam.fact_order o SET
          ngay_huy = coalesce(u.ngay_huy, o.ngay_huy),
          ngay_hoan = coalesce(u.ngay_hoan, o.ngay_hoan),
          ngay_hoan_1p = coalesce(u.ngay_hoan_1p, o.ngay_hoan_1p),
          financial_status = coalesce(u.financial_status, o.financial_status),
          synced_at = now()
        FROM jsonb_to_recordset($1::jsonb) AS u(
          order_key bigint,
          ngay_huy date,
          ngay_hoan date,
          ngay_hoan_1p date,
          financial_status text
        )
        WHERE o.order_key = u.order_key`,
        [JSON.stringify(chunk)]
      );
      updated += res.rowCount || 0;
    }

    console.log('[db] updated fact_order rows', updated);
    console.log(
      '[db] Nếu chưa apply view mới: node scripts/apply_vietnam_views.js rồi chạy lại script này'
    );
    await c.query('REFRESH MATERIALIZED VIEW vietnam.mv_fact_don_hang');

    const chk = await c.query(`
      SELECT
        count(*) FILTER (WHERE trang_thai_ten = 'returned'
          AND coalesce(ngay_hoan, ngay) BETWEEN $1::date AND $2::date)::int AS hoan,
        count(*) FILTER (WHERE trang_thai_ten = 'part_returned'
          AND coalesce(ngay_hoan_1p, ngay) BETWEEN $1::date AND $2::date)::int AS hoan_1p,
        count(*) FILTER (WHERE trang_thai_ten = 'canceled'
          AND coalesce(ngay_huy, ngay) BETWEEN $1::date AND $2::date)::int AS huy
      FROM vietnam.fact_don_hang_moi_nhat`, [from, to]);
    console.log('[db] KPI dash kỳ', from, to, chk.rows[0]);
  } finally {
    await c.end();
  }
})().catch((e) => {
  console.error(e.message || e);
  process.exit(1);
});