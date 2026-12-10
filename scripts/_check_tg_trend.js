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

const ENV = {
  ...loadEnv(path.join(__dirname, '..', 'be', '.env')),
};

(async () => {
  const c = new Client({
    connectionString: ENV.SUPABASE_DB_URL,
    ssl: { rejectUnauthorized: false },
  });
  await c.connect();

  const bounds = await c.query(`
    SELECT min(ngay)::text AS min_ngay, max(ngay)::text AS max_ngay,
           count(DISTINCT ngay)::int AS n_days
    FROM global.fact_doanh_thu_moi_nhat`);
  console.log('fact_doanh_thu bounds', bounds.rows[0]);

  const byMonth = await c.query(`
    SELECT to_char(f.ngay, 'YYYY-MM') AS ym,
           f.kho,
           count(DISTINCT f.ngay)::int AS days,
           round(sum(f.order_revenue_vnd) FILTER (WHERE d.phan_khuc = 'Mã trung gian')) AS dt_tg,
           round(sum(f.order_revenue_vnd)) AS dt_all,
           coalesce(sum(f.so_luong) FILTER (WHERE d.phan_khuc = 'Mã trung gian'),0)::float AS sl_tg
    FROM global.fact_doanh_thu_moi_nhat f
    LEFT JOIN global.dim_spu d ON d.spu_key = f.spu_key
    WHERE f.kho IN ('KHO NHẬT BẢN','KHO THÁI LAN')
    GROUP BY 1,2 ORDER BY 1,2`);
  console.log('by month kho TG');
  console.table(byMonth.rows);

  const curFrom = '2026-11-01';
  const curTo = '2026-11-26';
  const priorFrom = '2026-10-06';
  const priorTo = '2026-10-31';

  const cmp = await c.query(
    `
    SELECT
      CASE WHEN f.ngay BETWEEN $1 AND $2 THEN 'cur' ELSE 'prior' END AS ky,
      f.kho,
      round(sum(f.order_revenue_vnd) FILTER (WHERE d.phan_khuc = 'Mã trung gian')) AS dt_tg,
      count(DISTINCT f.ngay) FILTER (WHERE d.phan_khuc = 'Mã trung gian' AND f.order_revenue_vnd <> 0)::int AS days_tg,
      count(DISTINCT f.ngay)::int AS days_any
    FROM global.fact_doanh_thu_moi_nhat f
    LEFT JOIN global.dim_spu d ON d.spu_key = f.spu_key
    WHERE f.kho IN ('KHO NHẬT BẢN','KHO THÁI LAN')
      AND (f.ngay BETWEEN $1 AND $2 OR f.ngay BETWEEN $3 AND $4)
    GROUP BY 1,2 ORDER BY 1,2`,
    [curFrom, curTo, priorFrom, priorTo]
  );
  console.log('cur vs prior TG');
  console.table(cmp.rows);

  const all = await c.query(
    `
    SELECT
      CASE WHEN f.ngay BETWEEN $1 AND $2 THEN 'cur' ELSE 'prior' END AS ky,
      round(sum(f.order_revenue_vnd) FILTER (WHERE d.phan_khuc = 'Mã trung gian')) AS dt_tg
    FROM global.fact_doanh_thu_moi_nhat f
    LEFT JOIN global.dim_spu d ON d.spu_key = f.spu_key
    WHERE f.kho IN ('KHO NHẬT BẢN','KHO THÁI LAN')
      AND (f.ngay BETWEEN $1 AND $2 OR f.ngay BETWEEN $3 AND $4)
    GROUP BY 1`,
    [curFrom, curTo, priorFrom, priorTo]
  );
  const map = Object.fromEntries(all.rows.map((r) => [r.ky, Number(r.dt_tg)]));
  const pct = map.prior > 0 ? (map.cur - map.prior) / map.prior : null;
  console.log('All', map, 'pct', pct, 'ui', pct != null ? `${(pct * 100).toFixed(1)}%` : null);

  // ngày có data Oct
  const octDays = await c.query(`
    SELECT ngay::text, kho,
      round(sum(order_revenue_vnd)) AS dt,
      round(sum(order_revenue_vnd) FILTER (WHERE d.phan_khuc = 'Mã trung gian')) AS dt_tg
    FROM global.fact_doanh_thu_moi_nhat f
    LEFT JOIN global.dim_spu d ON d.spu_key = f.spu_key
    WHERE f.ngay BETWEEN '2026-10-01' AND '2026-10-31'
      AND f.kho IN ('KHO NHẬT BẢN','KHO THÁI LAN')
    GROUP BY 1,2
    HAVING sum(order_revenue_vnd) FILTER (WHERE d.phan_khuc = 'Mã trung gian') > 0
    ORDER BY 1,2`);
  console.log('Oct days with TG >0', octDays.rows.length);
  console.table(octDays.rows.slice(0, 40));

  // spu TG sample prior vs cur
  const top = await c.query(
    `
    SELECT ky, spu_key, dt_tg FROM (
      SELECT CASE WHEN f.ngay BETWEEN $1 AND $2 THEN 'cur' ELSE 'prior' END AS ky,
             f.spu_key,
             round(sum(f.order_revenue_vnd)) AS dt_tg,
             row_number() OVER (
               PARTITION BY CASE WHEN f.ngay BETWEEN $1 AND $2 THEN 'cur' ELSE 'prior' END
               ORDER BY sum(f.order_revenue_vnd) DESC
             ) AS rn
      FROM global.fact_doanh_thu_moi_nhat f
      JOIN global.dim_spu d ON d.spu_key = f.spu_key AND d.phan_khuc = 'Mã trung gian'
      WHERE f.kho IN ('KHO NHẬT BẢN','KHO THÁI LAN')
        AND (f.ngay BETWEEN $1 AND $2 OR f.ngay BETWEEN $3 AND $4)
      GROUP BY 1,2
    ) x WHERE rn <= 8 ORDER BY ky, dt_tg DESC`,
    [curFrom, curTo, priorFrom, priorTo]
  );
  console.log('top TG SPU');
  console.table(top.rows);

  // dim: bao nhiêu mã TG active / có bán
  const dim = await c.query(`
    SELECT count(*) FILTER (WHERE phan_khuc = 'Mã trung gian')::int AS n_tg_dim
    FROM global.dim_spu`);
  console.log('dim TG', dim.rows[0]);

  await c.end();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
