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

  const from = '2026-11-01';
  const to = '2026-11-26';

  const rows = await c.query(
    `
    SELECT f.spu_key,
           coalesce(d.ten_san_pham,'') AS ten,
           coalesce(d.phan_khuc,'') AS phan_khuc,
           coalesce(d.loai_ma,'') AS loai_ma,
           coalesce(d.chung_loai,'') AS chung_loai,
           d.spu_key IS NULL AS missing_dim,
           round(sum(f.order_revenue_vnd)) AS dt,
           coalesce(sum(f.so_luong),0)::float AS sl,
           coalesce(sum(f.don_chot),0)::float AS don,
           count(DISTINCT f.ngay)::int AS days,
           array_agg(DISTINCT f.kho) AS kho
    FROM global.fact_doanh_thu_moi_nhat f
    LEFT JOIN global.dim_spu d ON d.spu_key = f.spu_key
    WHERE f.ngay BETWEEN $1::date AND $2::date
      AND f.kho IN ('KHO NHẬT BẢN','KHO THÁI LAN')
      AND coalesce(nullif(btrim(d.phan_khuc),''),'(trống)') = '(trống)'
      AND coalesce(f.order_revenue_vnd,0) <> 0
    GROUP BY 1,2,3,4,5,6
    ORDER BY sum(f.order_revenue_vnd) DESC`,
    [from, to]
  );
  console.log('SPU phan_khuc trống có DT', rows.rows.length);
  console.table(
    rows.rows.map((r) => ({
      spu: r.spu_key,
      ten: (r.ten || '').slice(0, 40),
      loai_ma: r.loai_ma,
      missing_dim: r.missing_dim,
      dt: r.dt,
      sl: r.sl,
      don: r.don,
      kho: r.kho,
    }))
  );

  const tot = await c.query(
    `
    SELECT round(sum(f.order_revenue_vnd)) AS dt,
           coalesce(sum(f.don_chot),0)::float AS don
    FROM global.fact_doanh_thu_moi_nhat f
    LEFT JOIN global.dim_spu d ON d.spu_key = f.spu_key
    WHERE f.ngay BETWEEN $1::date AND $2::date
      AND f.kho IN ('KHO NHẬT BẢN','KHO THÁI LAN')
      AND (d.spu_key IS NULL OR nullif(btrim(d.phan_khuc),'') IS NULL)`,
    [from, to]
  );
  console.log('total', tot.rows[0]);

  // prior period same
  const prior = await c.query(
    `
    SELECT count(DISTINCT f.spu_key)::int AS n_spu,
           round(sum(f.order_revenue_vnd)) AS dt
    FROM global.fact_doanh_thu_moi_nhat f
    LEFT JOIN global.dim_spu d ON d.spu_key = f.spu_key
    WHERE f.ngay BETWEEN '2026-10-06' AND '2026-10-31'
      AND f.kho IN ('KHO NHẬT BẢN','KHO THÁI LAN')
      AND (d.spu_key IS NULL OR nullif(btrim(d.phan_khuc),'') IS NULL)
      AND coalesce(f.order_revenue_vnd,0) <> 0`
  );
  console.log('prior trống', prior.rows[0]);

  await c.end();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
