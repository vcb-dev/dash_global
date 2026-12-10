const fs = require('fs');
const path = require('path');
const { Client } = require(path.join(__dirname, '..', 'be', 'node_modules', 'pg'));

function loadEnv(p) {
  const e = { ...process.env };
  if (!fs.existsSync(p)) return e;
  fs.readFileSync(p, 'utf8')
    .split(/\r?\n/)
    .forEach((l) => {
      const m = l.match(/^\s*([^#=]+)=(.*)$/);
      if (m && e[m[1].trim()] === undefined) e[m[1].trim()] = m[2].trim();
    });
  return e;
}

const ENV = { ...loadEnv(path.join(__dirname, '..', 'be', '.env')) };

(async () => {
  const c = new Client({
    connectionString: ENV.SUPABASE_DB_URL,
    ssl: { rejectUnauthorized: false },
  });
  await c.connect();

  const bounds = await c.query(`
    SELECT 'don_hang' AS t, min(ngay)::text AS min_ngay, max(ngay)::text AS max_ngay,
           count(*)::int AS n, count(DISTINCT ngay)::int AS days
    FROM global.fact_don_hang_moi_nhat
    UNION ALL
    SELECT 'doanh_thu', min(ngay)::text, max(ngay)::text, count(*)::int, count(DISTINCT ngay)::int
    FROM global.fact_doanh_thu_moi_nhat`);
  console.log('bounds');
  console.table(bounds.rows);

  const byMonth = await c.query(`
    SELECT to_char(ngay,'YYYY-MM') AS ym, kho,
      count(*) FILTER (WHERE trang_thai_ten='canceled')::int AS huy,
      count(*) FILTER (WHERE trang_thai_ten='returned')::int AS hoan,
      count(*)::int AS don
    FROM global.fact_don_hang_moi_nhat
    WHERE kho IN ('KHO THÁI LAN','KHO NHẬT BẢN')
      AND ngay >= '2026-10-01'
    GROUP BY 1,2 ORDER BY 1,2`);
  console.log('don_hang by month');
  console.table(byMonth.rows);

  const cmp = await c.query(`
    SELECT
      CASE WHEN ngay BETWEEN '2026-11-01' AND '2026-11-26' THEN 'cur'
           WHEN ngay BETWEEN '2026-10-06' AND '2026-10-31' THEN 'prior' END AS ky,
      kho,
      count(*) FILTER (WHERE trang_thai_ten='canceled')::int AS huy,
      count(*) FILTER (WHERE trang_thai_ten='returned')::int AS hoan
    FROM global.fact_don_hang_moi_nhat
    WHERE kho IN ('KHO THÁI LAN','KHO NHẬT BẢN')
      AND (ngay BETWEEN '2026-11-01' AND '2026-11-26'
        OR ngay BETWEEN '2026-10-06' AND '2026-10-31')
    GROUP BY 1,2 ORDER BY 2,1`);
  console.log('huy/hoan cur vs prior');
  console.table(cmp.rows);

  await c.end();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
