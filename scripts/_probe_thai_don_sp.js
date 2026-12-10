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

const excl = `('canceled','returned','part_returned','new','pending')`;
const hangBan = `
  coalesce(d.phan_khuc,'') <> 'Dịch vụ/Đặt hàng'
  AND coalesce(d.loai_ma,'') <> 'Hộp/Phụ kiện'
  AND coalesce(d.loai_tru_doanh_thu, false) = false
  AND coalesce(d.ten_san_pham,'') !~* 'b[oộ][[:space:]]*đo[[:space:]]*ni|bo[[:space:]]*do[[:space:]]*ni'
  AND coalesce(ct.ten_san_pham,'') !~* 'b[oộ][[:space:]]*đo[[:space:]]*ni|bo[[:space:]]*do[[:space:]]*ni'
`;

(async () => {
  const c = new Client({ connectionString: env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false } });
  await c.connect();
  const from = '2026-11-01';
  const to = '2026-11-26';

  const raw = await c.query(
    `
    SELECT count(DISTINCT o.order_id)::int don,
           coalesce(sum(ct.so_luong),0)::float sp
    FROM global.fact_don_hang_moi_nhat o
    LEFT JOIN global.fact_don_hang_ct_moi_nhat ct ON ct.order_id = o.order_id
    WHERE o.ngay BETWEEN $1 AND $2 AND o.kho ILIKE '%THÁI%'
      AND o.trang_thai_ten NOT IN ${excl}`,
    [from, to]
  );
  console.log('Thai raw excl status', raw.rows[0]);

  const hb = await c.query(
    `
    SELECT count(DISTINCT o.order_id)::int don,
           coalesce(sum(ct.so_luong),0)::float sp
    FROM global.fact_don_hang_moi_nhat o
    JOIN global.fact_don_hang_ct_moi_nhat ct ON ct.order_id = o.order_id
    LEFT JOIN global.dim_spu d ON d.spu_key = ct.spu_key
    WHERE o.ngay BETWEEN $1 AND $2 AND o.kho ILIKE '%THÁI%'
      AND o.trang_thai_ten NOT IN ${excl}
      AND ct.spu_key IS NOT NULL AND btrim(ct.spu_key) <> ''
      AND ${hangBan}`,
    [from, to]
  );
  console.log('Thai hang ban lines only', hb.rows[0]);

  const hbOrd = await c.query(
    `
    SELECT count(*)::int don,
           coalesce(sum(sp),0)::float sp
    FROM (
      SELECT o.order_id,
             coalesce(sum(ct.so_luong) FILTER (WHERE ${hangBan}),0)::float AS sp
      FROM global.fact_don_hang_moi_nhat o
      LEFT JOIN global.fact_don_hang_ct_moi_nhat ct ON ct.order_id = o.order_id
      LEFT JOIN global.dim_spu d ON d.spu_key = ct.spu_key
      WHERE o.ngay BETWEEN $1 AND $2 AND o.kho ILIKE '%THÁI%'
        AND o.trang_thai_ten NOT IN ${excl}
      GROUP BY o.order_id
      HAVING coalesce(sum(ct.so_luong) FILTER (WHERE ${hangBan}),0) > 0
         OR EXISTS (
           SELECT 1 FROM global.fact_don_hang_ct_moi_nhat ct2
           LEFT JOIN global.dim_spu d2 ON d2.spu_key = ct2.spu_key
           WHERE ct2.order_id = o.order_id AND ct2.spu_key IS NOT NULL AND btrim(ct2.spu_key) <> ''
             AND coalesce(d2.phan_khuc,'') <> 'Dịch vụ/Đặt hàng'
             AND coalesce(d2.loai_ma,'') <> 'Hộp/Phụ kiện'
             AND coalesce(d2.loai_tru_doanh_thu, false) = false
             AND coalesce(d2.ten_san_pham,'') !~* 'b[oộ][[:space:]]*đo[[:space:]]*ni|bo[[:space:]]*do[[:space:]]*ni'
         )
    ) t`,
    [from, to]
  );
  console.log('Thai orders with hang ban + sp hang ban', hbOrd.rows[0]);

  const onlyExclHuy = await c.query(
    `
    SELECT count(DISTINCT o.order_id)::int don,
           coalesce(sum(ct.so_luong),0)::float sp
    FROM global.fact_don_hang_moi_nhat o
    LEFT JOIN global.fact_don_hang_ct_moi_nhat ct ON ct.order_id = o.order_id
    WHERE o.ngay BETWEEN $1 AND $2 AND o.kho ILIKE '%THÁI%'
      AND o.trang_thai_ten NOT IN ('canceled','returned')`,
    [from, to]
  );
  console.log('Thai only canceled+returned', onlyExclHuy.rows[0]);

  const st = await c.query(
    `
    SELECT trang_thai_ten, count(*)::int n
    FROM global.fact_don_hang_moi_nhat
    WHERE ngay BETWEEN $1 AND $2 AND kho ILIKE '%THÁI%'
    GROUP BY 1 ORDER BY n DESC`,
    [from, to]
  );
  console.log('Thai status', st.rows);

  await c.end();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
