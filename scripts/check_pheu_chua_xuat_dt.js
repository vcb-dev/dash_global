const fs = require('fs');
const path = require('path');
const { Client } = require(path.join(__dirname, '..', 'be', 'node_modules', 'pg'));

const env = {};
fs.readFileSync(path.join(__dirname, '..', 'be', '.env'), 'utf8')
  .split(/\r?\n/)
  .forEach((l) => {
    const m = l.match(/^\s*([^#=]+)=(.*)$/);
    if (m) env[m[1].trim()] = m[2].trim();
  });

(async () => {
  const c = new Client({
    connectionString: env.SUPABASE_DB_URL,
    ssl: { rejectUnauthorized: false },
  });
  await c.connect();
  const S = env.DB_SCHEMA || 'global';
  const cols = await c.query(
    `SELECT column_name FROM information_schema.columns
     WHERE table_schema = $1 AND table_name = 'fact_doanh_thu_moi_nhat' ORDER BY 1`,
    [S]
  );
  console.log('fact_doanh_thu cols:', cols.rows.map((r) => r.column_name).join(', '));

  const age = await c.query(
    `
    SELECT
      CASE
        WHEN ('2026-11-26'::date - o.ngay) <= 3 THEN '0-3'
        WHEN ('2026-11-26'::date - o.ngay) <= 7 THEN '4-7'
        WHEN ('2026-11-26'::date - o.ngay) <= 14 THEN '8-14'
        WHEN ('2026-11-26'::date - o.ngay) <= 30 THEN '15-30'
        ELSE '>30'
      END AS bucket,
      count(*)::int AS don,
      coalesce(sum(o.tong_sau_giam),0)::float AS dt
    FROM "${S}"."fact_don_hang_moi_nhat" o
    WHERE o.ngay BETWEEN '2026-11-01' AND '2026-11-26'
      AND o.ngay_xuat IS NULL
      AND o.trang_thai_ten IN ('waitting','submitted','new')
    GROUP BY 1
    ORDER BY 1`
  );
  console.log('age buckets', age.rows);
  await c.end();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
