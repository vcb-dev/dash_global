#!/usr/bin/env node
/**
 * Kéo tỉnh/thành giao hàng (shipping_address.province) về vietnam.fact_order
 *   rồi rebuild matview + view để Power BI / web dash dùng được.
 *
 * Usage:
 *   node scripts/sync_sapo_shipping_province.js                 # mặc định 2026-06-01 → hôm nay
 *   node scripts/sync_sapo_shipping_province.js 2026-06-01 2026-12-31
 *   node scripts/sync_sapo_shipping_province.js --no-rebuild    # chỉ update, không drop/create mv
 */
const path = require('path');
const { Client } = require(path.join(__dirname, '..', 'be', 'node_modules', 'pg'));
const { loadSapoEnv, fetchOrdersByCreatedOn } = require('./sapo_util');

function parseArgs() {
  const rebuild = !process.argv.includes('--no-rebuild');
  const dates = process.argv.slice(2).filter((a) => /^\d{4}-\d{2}-\d{2}$/.test(a));
  const from = dates[0] || '2026-06-01';
  const to = dates[1] || new Date().toISOString().slice(0, 10);
  return { from, to, rebuild };
}

const MV_SQL = `
CREATE MATERIALIZED VIEW vietnam.mv_fact_don_hang AS
WITH qty AS (
  SELECT fact_order_line.order_key,
         COALESCE(sum(fact_order_line.quantity), 0::numeric) AS so_luong
    FROM vietnam.fact_order_line
   GROUP BY fact_order_line.order_key
)
SELECT o.synced_at AS lan_tai,
       o.date_key AS ngay,
       o.order_name AS order_id,
       o.order_key::text AS system_id,
       COALESCE(l.name, '') AS kho,
       CASE
         WHEN o.financial_status = 'partially_refunded' THEN 5
         WHEN o.financial_status = 'refunded' THEN 4
         WHEN o.cancelled_at IS NOT NULL THEN 3
         WHEN o.fulfillment_status = 'fulfilled'
              AND o.financial_status IN ('paid','partially_paid') THEN 2
         ELSE 1
       END AS trang_thai,
       CASE
         WHEN o.financial_status = 'partially_refunded' THEN 'part_returned'
         WHEN o.financial_status = 'refunded' THEN 'returned'
         WHEN o.cancelled_at IS NOT NULL THEN 'canceled'
         WHEN o.fulfillment_status = 'fulfilled'
              AND o.financial_status IN ('paid','partially_paid') THEN 'delivered'
         ELSE 'pending'
       END AS trang_thai_ten,
       o.customer_key::text AS customer_id,
       NULL::text AS customer_code,
       NULL::text AS bill_phone,
       NULL::text AS bill_name,
       o.channel_key AS kenh,
       NULL::text AS ads_source,
       o.staff_key::text AS nv_ban,
       o.staff_key::text AS nv_tao,
       COALESCE(o.subtotal_price, 0) AS tong_tien,
       COALESCE(o.total_discounts, 0) AS tong_giam,
       COALESCE(o.total_price, 0) AS tong_sau_giam,
       COALESCE(q.so_luong, 0) AS so_luong,
       0 AS is_livestream,
       NULL::text AS ly_do_tra,
       o.ordered_at::text AS inserted_at,
       o.ngay_xuat,
       o.ngay_thanh_cong,
       COALESCE(o.ngay_huy, (o.cancelled_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date) AS ngay_huy,
       o.ngay_hoan,
       o.ngay_hoan_1p,
       o.shipping_province
  FROM vietnam.fact_order o
  LEFT JOIN vietnam.dim_location l ON l.location_key = o.location_key
  LEFT JOIN qty q ON q.order_key = o.order_key
 WHERE NOT EXISTS (
         SELECT 1 FROM vietnam.kho_loai_tru x WHERE x.kho = l.name
       );
`;

const VIEW_SQL = `
CREATE VIEW vietnam.fact_don_hang_moi_nhat AS
SELECT lan_tai, ngay, order_id, system_id, kho,
       trang_thai, trang_thai_ten, customer_id, customer_code,
       bill_phone, bill_name, kenh, ads_source, nv_ban, nv_tao,
       tong_tien, tong_giam, tong_sau_giam, so_luong,
       is_livestream, ly_do_tra, inserted_at,
       ngay_xuat, ngay_thanh_cong, ngay_huy, ngay_hoan, ngay_hoan_1p,
       shipping_province
  FROM vietnam.mv_fact_don_hang;
`;

(async () => {
  const { from, to, rebuild } = parseArgs();
  const { DB_URL, auth, base } = loadSapoEnv();
  const createdMin = `${from}T00:00:00Z`;
  const createdMax = `${to}T23:59:59Z`;

  console.log(`[sapo] fetch orders ${from} → ${to}`);
  const orders = await fetchOrdersByCreatedOn(base, auth, createdMin, createdMax, (page, n) => {
    if (page % 5 === 0) console.log(`  page ${page}, orders ${n}`);
  });
  console.log(`[sapo] fetched ${orders.length} orders`);

  const updates = [];
  for (const o of orders) {
    const ship = o.shipping_address || {};
    const province = (ship.province || ship.province_name || '').trim() || null;
    if (!province) continue;
    updates.push({ order_key: Number(o.id), shipping_province: province });
  }
  console.log(`[parse] ${updates.length} đơn có shipping province`);

  const c = new Client({ connectionString: DB_URL, ssl: { rejectUnauthorized: false } });
  await c.connect();
  try {
    await c.query("SET statement_timeout = '600000'");

    console.log('[db] ALTER fact_order add shipping_province');
    await c.query(`ALTER TABLE vietnam.fact_order ADD COLUMN IF NOT EXISTS shipping_province text`);

    let updated = 0;
    const BATCH = 500;
    for (let i = 0; i < updates.length; i += BATCH) {
      const chunk = updates.slice(i, i + BATCH);
      const res = await c.query(
        `UPDATE vietnam.fact_order o
            SET shipping_province = u.shipping_province,
                synced_at = now()
           FROM jsonb_to_recordset($1::jsonb) AS u(order_key bigint, shipping_province text)
          WHERE o.order_key = u.order_key`,
        [JSON.stringify(chunk)]
      );
      updated += res.rowCount || 0;
    }
    console.log(`[db] updated ${updated}/${updates.length} đơn`);

    if (rebuild) {
      console.log('[db] DROP + CREATE mv_fact_don_hang + view fact_don_hang_moi_nhat');
      await c.query(`DROP MATERIALIZED VIEW IF EXISTS vietnam.mv_fact_don_hang CASCADE`);
      await c.query(MV_SQL);
      await c.query(VIEW_SQL);
      console.log('[db] rebuild done');
    } else {
      console.log('[hint] chạy không --no-rebuild để tự drop+create mv/view');
    }

    const stat = (
      await c.query(`
        SELECT count(*)::int AS tong,
               count(shipping_province)::int AS co_province
          FROM vietnam.fact_order
         WHERE date_key >= DATE '${from}'`)
    ).rows[0];
    console.log('[verify]', stat);

    const topProv = (
      await c.query(`
        SELECT shipping_province, count(*)::int AS so_don
          FROM vietnam.fact_don_hang_moi_nhat
         WHERE ngay >= DATE '${from}' AND shipping_province IS NOT NULL
         GROUP BY shipping_province
         ORDER BY so_don DESC
         LIMIT 10`)
    ).rows;
    console.log('[top 10 tỉnh/thành]');
    console.table(topProv);
  } finally {
    await c.end();
  }
})().catch((e) => {
  console.error(e.message || e);
  process.exit(1);
});
