#!/usr/bin/env node
/**
 * Kéo ngày phễu đơn VN từ Sapo REST → vietnam.fact_order (+ refresh matview đơn hàng).
 * - Chốt: created_on (VN date)
 * - Xuất: fulfillment.issued_on, ngày hàng ra khỏi kho như kế toán (chốt 29/12/2026)
 * - Thành công: fulfillment.delivered_on (không gán TC = ngày chốt)
 *
 * Docs: https://docs.sapo.vn/docs/api/admin-rest/overview/
 *
 * Usage:
 *   node scripts/sync_sapo_orders_funnel.js
 *   node scripts/sync_sapo_orders_funnel.js 2026-05-01 2026-12-31
 *   node scripts/sync_sapo_orders_funnel.js --refresh-views
 */
const path = require('path');
const { Client } = require(path.join(__dirname, '..', 'be', 'node_modules', 'pg'));
const {
  loadSapoEnv,
  funnelDatesFromOrder,
  fetchOrdersByCreatedOn,
} = require('./sapo_util');

function parseArgs() {
  const refreshViews = !process.argv.includes('--no-refresh-views');
  const dates = process.argv.slice(2).filter((a) => /^\d{4}-\d{2}-\d{2}$/.test(a));
  let from = dates[0];
  let to = dates[1];
  if (!from) {
    const d = new Date();
    d.setDate(d.getDate() - 45);
    from = d.toISOString().slice(0, 10);
  }
  if (!to) to = new Date().toISOString().slice(0, 10);
  return { from, to, refreshViews };
}

(async () => {
  const { from, to, refreshViews } = parseArgs();
  const { DB_URL, auth, base } = loadSapoEnv();
  const createdMin = `${from}T00:00:00Z`;
  const createdMax = `${to}T23:59:59Z`;

  console.log(`[sapo] orders created_on ${from} → ${to} (Sapo list cần cửa sổ created_on)`);
  const orders = await fetchOrdersByCreatedOn(base, auth, createdMin, createdMax, (page, n) => {
    if (page % 5 === 0) console.log(`  page ${page}, orders ${n}`);
  });
  console.log(`[sapo] fetched ${orders.length} orders`);

  const updates = [];
  for (const o of orders) {
    const f = funnelDatesFromOrder(o);
    updates.push({
      order_key: Number(o.id),
      ngay_xuat: f.ngay_xuat,
      ngay_thanh_cong: f.ngay_thanh_cong,
      fulfillment_status: o.fulfillment_status || null,
      financial_status: o.financial_status || null,
    });
  }

  const c = new Client({ connectionString: DB_URL, ssl: { rejectUnauthorized: false } });
  await c.connect();
  try {
    await c.query("SET statement_timeout = '600000'");
    await c.query(`
      ALTER TABLE vietnam.fact_order ADD COLUMN IF NOT EXISTS ngay_xuat date;
      ALTER TABLE vietnam.fact_order ADD COLUMN IF NOT EXISTS ngay_thanh_cong date;
    `);

    let updated = 0;
    const BATCH = 500;
    for (let i = 0; i < updates.length; i += BATCH) {
      const chunk = updates.slice(i, i + BATCH);
      const res = await c.query(
        `
        UPDATE vietnam.fact_order o SET
          ngay_xuat = u.ngay_xuat,
          ngay_thanh_cong = u.ngay_thanh_cong,
          synced_at = now()
        FROM jsonb_to_recordset($1::jsonb) AS u(
          order_key bigint,
          ngay_xuat date,
          ngay_thanh_cong date
        )
        WHERE o.order_key = u.order_key`,
        [JSON.stringify(chunk)]
      );
      updated += res.rowCount || 0;
    }
    const missing = updates.length - updated;

    const stat = (
      await c.query(`
      SELECT
        count(*)::int AS tong,
        count(ngay_xuat)::int AS co_xuat,
        count(ngay_thanh_cong)::int AS co_tc,
        count(*) FILTER (WHERE ngay_xuat IS NOT NULL AND ngay_thanh_cong IS NOT NULL
          AND ngay_thanh_cong >= ngay_xuat)::int AS tc_sau_xuat
      FROM vietnam.fact_order`)
    ).rows[0];

    console.log('[db] updated rows', updated, '| chưa có fact_order (chạy python -m etl.sync --resource orders):', missing);
    console.table([stat]);

    if (refreshViews) {
      console.log('[db] REFRESH matviews DT + đơn …');
      await c.query('REFRESH MATERIALIZED VIEW vietnam.mv_fact_doanh_thu_raw');
      await c.query('REFRESH MATERIALIZED VIEW vietnam.mv_fact_don_hang');
      console.log('[db] done refresh');
    } else {
      console.log('[hint] Chạy apply_vietnam_views.js hoặc thêm --refresh-views sau khi sửa view SQL.');
    }
  } finally {
    await c.end();
  }
})().catch((e) => {
  console.error(e.message || e);
  process.exit(1);
});