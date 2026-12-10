const fs = require('fs');
const path = require('path');
const { Client } = require(path.join(__dirname, '..', 'be', 'node_modules', 'pg'));
const e = {};
fs.readFileSync(path.join(__dirname, '..', 'be', '.env'), 'utf8')
  .split(/\r?\n/)
  .forEach((l) => {
    const m = l.match(/^\s*([^#=]+)=(.*)$/);
    if (m) e[m[1].trim()] = m[2].trim();
  });

(async () => {
  const c = new Client({ connectionString: e.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false } });
  await c.connect();
  const r = await c.query(`
    SELECT
      (SELECT count(*)::int FROM global.fact_doanh_thu_moi_nhat
        WHERE ngay BETWEEN '2026-11-01' AND '2026-11-26') AS dt_rows,
      (SELECT coalesce(sum(order_revenue_vnd),0)::bigint FROM global.fact_doanh_thu_moi_nhat
        WHERE ngay BETWEEN '2026-11-01' AND '2026-11-26') AS dt_sum,
      (SELECT count(*)::int FROM global.fact_don_hang_moi_nhat
        WHERE ngay BETWEEN '2026-11-01' AND '2026-11-26') AS don_rows,
      (SELECT count(*)::int FROM pg_tables
        WHERE schemaname='global' AND tablename = ANY($1)) AS dropped_tables_left,
      (SELECT count(*)::int FROM pg_views
        WHERE schemaname='global' AND viewname = ANY($2)) AS dropped_views_left
  `, [
    ['dim_sku_attrs', 'ton_xau_chot'],
    ['fact_don_hang_bi', 'fact_don_hang_ct_bi', 'vw_doanh_thu_tong'],
  ]);
  console.log(r.rows[0]);
  await c.end();
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
