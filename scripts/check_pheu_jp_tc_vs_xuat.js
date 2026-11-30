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
  const r = (
    await c.query(
      `
    SELECT
      count(*) FILTER (WHERE ngay_xuat BETWEEN $1 AND $2)::int AS don_xuat_trong_ky,
      coalesce(sum(tong_sau_giam) FILTER (WHERE ngay_xuat BETWEEN $1 AND $2),0)::float AS dt_xuat,
      count(*) FILTER (WHERE ngay_thanh_cong BETWEEN $1 AND $2)::int AS don_tc_trong_ky,
      coalesce(sum(tong_sau_giam) FILTER (WHERE ngay_thanh_cong BETWEEN $1 AND $2),0)::float AS dt_tc,
      count(*) FILTER (
        WHERE ngay_thanh_cong BETWEEN $1 AND $2 AND ngay_xuat IS NOT NULL AND ngay_xuat < $1
      )::int AS don_tc_xuat_truoc_ky,
      coalesce(sum(tong_sau_giam) FILTER (
        WHERE ngay_thanh_cong BETWEEN $1 AND $2 AND ngay_xuat IS NOT NULL AND ngay_xuat < $1
      ),0)::float AS dt_tc_xuat_truoc_ky,
      count(*) FILTER (
        WHERE ngay_xuat BETWEEN $1 AND $2
          AND (ngay_thanh_cong IS NULL OR ngay_thanh_cong > $2)
      )::int AS don_xuat_chua_tc_trong_ky
    FROM "${S}"."fact_don_hang_moi_nhat" o
    WHERE o.kho ILIKE '%NHẬT%' OR o.kho ILIKE '%NHAT%'
    `,
      ['2026-11-01', '2026-11-26']
    )
  ).rows[0];
  console.log(JSON.stringify(r, null, 2));
  await c.end();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
