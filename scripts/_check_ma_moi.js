const fs = require('fs');
const path = require('path');
const { Client } = require(path.join(__dirname, '..', 'be', 'node_modules', 'pg'));
const { runWithSchema } = require('../be/lib/db');
const queries = require('../be/lib/queries');

function loadEnv() {
  const e = { ...process.env };
  const p = path.join(__dirname, '..', 'be', '.env');
  if (fs.existsSync(p)) {
    fs.readFileSync(p, 'utf8').split(/\r?\n/).forEach((l) => {
      const m = l.match(/^\s*([^#=]+)=(.*)$/);
      if (m && e[m[1].trim()] === undefined) e[m[1].trim()] = m[2].trim();
    });
  }
  return e;
}

const FROM = process.argv[2] || '2026-11-01';
const TO = process.argv[3] || '2026-11-30';

(async () => {
  const env = loadEnv();
  const c = new Client({ connectionString: env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false } });
  await c.connect();

  const schemas = (await c.query(
    `SELECT schema_name FROM information_schema.schemata
     WHERE schema_name IN ('public','vietnam','global') ORDER BY 1`
  )).rows.map((r) => r.schema_name);
  console.log('schemas on dash DB:', schemas);

  const pubCols = await c.query(
    `SELECT table_name, column_name FROM information_schema.columns
     WHERE table_schema = 'public'
       AND (column_name ILIKE '%mã%' OR column_name ILIKE '%ma_%' OR column_name ILIKE '%cu_moi%'
            OR column_name ILIKE '%moi%' OR column_name ILIKE '%spu%')
     ORDER BY 1,2 LIMIT 80`
  );
  console.log('public cols sample', pubCols.rows.slice(0, 40));

  for (const t of ['doanh_thu', 'bi_doanh_thu_ky', 'dim_spu', 'spu', 'products']) {
    const ex = await c.query(
      `SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name=$1`,
      [t]
    );
    if (ex.rows.length) console.log('public table exists:', t);
  }

  const ov = await runWithSchema('vietnam', () =>
    queries.overview({ from: FROM, to: TO, kho: 'All', phan_khuc: 'All', phan_nhom: 'All', ma_cu_moi: 'All' })
  );
  console.log(`\nDash VN overview byMa ${FROM}..${TO}:`, ov.byMa);

  const dim = await c.query(`
    SELECT coalesce(nullif(btrim(ma_cu_moi),''),'Mã cũ') AS ma, count(*)::int AS so_spu
    FROM vietnam.dim_spu
    GROUP BY 1 ORDER BY 1`);
  console.log('\nvietnam.dim_spu ma_cu_moi counts:', dim.rows);

  const dtByMa = await c.query(
    `
    SELECT coalesce(nullif(btrim(d.ma_cu_moi),''),'Mã cũ') AS ma_cu_moi,
           sum(f.order_revenue_vnd)::float AS dt,
           count(DISTINCT f.spu_key)::int AS so_spu
    FROM vietnam.fact_doanh_thu_moi_nhat f
    JOIN vietnam.dim_spu d ON d.spu_key = f.spu_key
    WHERE f.ngay BETWEEN $1::date AND $2::date
      AND coalesce(d.phan_khuc,'') NOT IN ('Dịch vụ/Đặt hàng','Mã trung gian')
      AND coalesce(d.loai_tru_doanh_thu, false) = false
    GROUP BY 1 ORDER BY dt DESC`,
    [FROM, TO]
  );
  console.log('VN fact DT by dim ma_cu_moi:', dtByMa.rows.map((r) => ({
    ma: r.ma_cu_moi,
    dt_ty: (r.dt / 1e9).toFixed(2) + ' tỷ',
    so_spu: r.so_spu,
  })));

  const pdCols = await c.query(
    `SELECT column_name FROM information_schema.columns
     WHERE table_schema='public' AND table_name='pancake_dashboard' ORDER BY ordinal_position`
  );
  if (pdCols.rows.length) {
    console.log('\npublic.pancake_dashboard cols:', pdCols.rows.map((r) => r.column_name).join(', '));
    const mk = await c.query(
      `SELECT market, count(*)::int n FROM public.pancake_dashboard GROUP BY 1 ORDER BY n DESC LIMIT 10`
    );
    console.log('pancake_dashboard markets:', mk.rows);

    const ns = await c.query(
      `
      SELECT coalesce(new_spu::text, '?') AS new_spu,
             coalesce(is_new_sku::text, '?') AS is_new_sku,
             sum(revenue::numeric)::float AS rev,
             count(DISTINCT spu)::int AS so_spu
      FROM public.pancake_dashboard
      WHERE sale_date::date BETWEEN $1::date AND $2::date
      GROUP BY 1, 2 ORDER BY rev DESC`,
      [FROM, TO]
    );
    console.log(`public.pancake_dashboard DT by new_spu ${FROM}..${TO}:`, ns.rows.map((r) => ({
      new_spu: r.new_spu,
      is_new_sku: r.is_new_sku,
      rev_ty: (r.rev / 1e9).toFixed(2) + ' tỷ',
      so_spu: r.so_spu,
    })));
  }

  const mis = await c.query(`
    SELECT
      count(*) FILTER (WHERE ngay_tao_ma >= current_date - 30)::int AS tao_30d,
      count(*) FILTER (WHERE ngay_tao_ma >= current_date - 30 AND ma_cu_moi = 'Mã cũ')::int AS tao_30d_nhung_cu,
      count(*) FILTER (WHERE phan_khuc = 'Hàng mới')::int AS pk_hang_moi,
      count(*) FILTER (WHERE phan_khuc = 'Hàng mới' AND ma_cu_moi = 'Mã mới')::int AS hang_moi_la_ma_moi
    FROM vietnam.dim_spu`);
  console.log('VN dim rule probe:', mis.rows[0]);

  const altDt = await c.query(
    `
    SELECT
      sum(f.order_revenue_vnd) FILTER (
        WHERE d.ngay_tao_ma >= ($2::date - INTERVAL '30 days')::date
      )::float AS dt_tao_30d,
      sum(f.order_revenue_vnd) FILTER (WHERE d.phan_khuc = 'Hàng mới')::float AS dt_hang_moi,
      sum(f.order_revenue_vnd) FILTER (WHERE d.ma_cu_moi = 'Mã mới')::float AS dt_dim_ma_moi,
      sum(f.order_revenue_vnd)::float AS dt_tong
    FROM vietnam.fact_doanh_thu_moi_nhat f
    JOIN vietnam.dim_spu d ON d.spu_key = f.spu_key
    WHERE f.ngay BETWEEN $1::date AND $2::date`,
    [FROM, TO]
  );
  console.log(`VN DT alt rules ${FROM}..${TO}:`, {
    dim_ma_moi_ty: (altDt.rows[0].dt_dim_ma_moi / 1e9).toFixed(2),
    tao_30d_ty: (altDt.rows[0].dt_tao_30d / 1e9).toFixed(2),
    hang_moi_ty: (altDt.rows[0].dt_hang_moi / 1e9).toFixed(2),
    tong_ty: (altDt.rows[0].dt_tong / 1e9).toFixed(2),
  });

  const g = await c.query(
    `SELECT coalesce(nullif(btrim(ma_cu_moi),''),'Mã cũ') AS ma, count(*)::int n
     FROM global.dim_spu GROUP BY 1`
  );
  console.log('\nglobal.dim_spu ma_cu_moi:', g.rows);

  const maps = await c.query(
    `SELECT table_name FROM information_schema.tables
     WHERE table_schema='public' AND (
       table_name ILIKE '%map%' OR table_name ILIKE '%spu%' OR table_name ILIKE '%ma_%'
     ) ORDER BY 1 LIMIT 30`
  );
  console.log('public tables map/spu:', maps.rows.map((r) => r.table_name));

  await c.end();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});