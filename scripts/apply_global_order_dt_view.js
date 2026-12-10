/**
 * Global: fact_doanh_thu_moi_nhat từ trang Đơn hàng POS (chốt = loại trừ hủy/hoàn),
 * không dùng analytics/sale. Tồn kho vẫn từ sync_dt_ton (xuất nhập).
 *
 * Usage: node scripts/apply_global_order_dt_view.js
 */
const fs = require('fs');
const path = require('path');
const { Client } = require(path.join(__dirname, '..', 'be', 'node_modules', 'pg'));

function loadEnv(p) {
  const env = { ...process.env };
  if (!fs.existsSync(p)) return env;
  fs.readFileSync(p, 'utf8')
    .split(/\r?\n/)
    .forEach((l) => {
      const m = l.match(/^\s*([^#=]+)=(.*)$/);
      if (m && env[m[1].trim()] === undefined) env[m[1].trim()] = m[2].trim();
    });
  return env;
}

const ENV = loadEnv(path.join(__dirname, '..', 'be', '.env'));
const SCHEMA = ENV.DB_SCHEMA || 'global';

const SQL = `
CREATE OR REPLACE VIEW "${SCHEMA}"."fact_doanh_thu_moi_nhat" AS
WITH odc AS (
  SELECT ct.order_id,
         sum(greatest(coalesce(ct.so_luong,0)*coalesce(ct.gia_niem_yet,0)-coalesce(ct.tong_giam_dong,0),0))::numeric AS rev_all,
         sum(greatest(coalesce(ct.so_luong,0)*coalesce(ct.gia_niem_yet,0)-coalesce(ct.tong_giam_dong,0),0))
           FILTER (WHERE (
             ct.spu_key IN ('DỊCH VỤ XI VÀNG VÀNG TRANG SỨC')
             OR upper(coalesce(d.ten_san_pham,'')) = 'XIVANGVANG'
             OR (
               coalesce(d.phan_khuc,'') <> 'Dịch vụ/Đặt hàng'
               AND coalesce(d.loai_ma,'') <> 'Hộp/Phụ kiện'
               AND coalesce(d.loai_tru_doanh_thu, false) = false
               AND upper(coalesce(ct.spu_key,'')) NOT IN ('C500391')
               AND coalesce(d.ten_san_pham,'') !~* 'b[oộ][[:space:]]*đo[[:space:]]*ni|bo[[:space:]]*do[[:space:]]*ni'
             )
           ))::numeric AS rev_ok
  FROM "${SCHEMA}"."fact_don_hang_ct_moi_nhat" ct
  LEFT JOIN "${SCHEMA}"."dim_spu" d ON d.spu_key = ct.spu_key
  GROUP BY ct.order_id
),
line AS (
  SELECT o.ngay,
         ct.kho,
         ct.sku,
         ct.spu_key,
         coalesce(nullif(btrim(ct.size),''), '(none)') AS size,
         o.order_id,
         coalesce(ct.so_luong,0)::numeric AS so_luong,
         greatest(coalesce(ct.so_luong,0)*coalesce(ct.gia_niem_yet,0)-coalesce(ct.tong_giam_dong,0),0)::numeric AS line_rev,
         odc.rev_all,
         odc.rev_ok,
         (
           ct.spu_key IN ('DỊCH VỤ XI VÀNG VÀNG TRANG SỨC')
           OR upper(coalesce(d.ten_san_pham,'')) = 'XIVANGVANG'
           OR (
             coalesce(d.phan_khuc,'') <> 'Dịch vụ/Đặt hàng'
             AND coalesce(d.loai_ma,'') <> 'Hộp/Phụ kiện'
             AND coalesce(d.loai_tru_doanh_thu, false) = false
             AND upper(coalesce(ct.spu_key,'')) NOT IN ('C500391')
             AND coalesce(d.ten_san_pham,'') !~* 'b[oộ][[:space:]]*đo[[:space:]]*ni|bo[[:space:]]*do[[:space:]]*ni'
           )
         ) AS dv_ok,
         CASE
           WHEN (
             ct.spu_key IN ('DỊCH VỤ XI VÀNG VÀNG TRANG SỨC')
             OR upper(coalesce(d.ten_san_pham,'')) = 'XIVANGVANG'
             OR (
               coalesce(d.phan_khuc,'') <> 'Dịch vụ/Đặt hàng'
               AND coalesce(d.loai_ma,'') <> 'Hộp/Phụ kiện'
               AND coalesce(d.loai_tru_doanh_thu, false) = false
               AND upper(coalesce(ct.spu_key,'')) NOT IN ('C500391')
               AND coalesce(d.ten_san_pham,'') !~* 'b[oộ][[:space:]]*đo[[:space:]]*ni|bo[[:space:]]*do[[:space:]]*ni'
             )
           )
           AND coalesce(odc.rev_ok,0) > 0
           AND coalesce(odc.rev_all,0) > 0
           THEN (coalesce(o.tong_sau_giam,0)::numeric * (odc.rev_ok / odc.rev_all))
             * (greatest(coalesce(ct.so_luong,0)*coalesce(ct.gia_niem_yet,0)-coalesce(ct.tong_giam_dong,0),0) / odc.rev_ok)
           ELSE 0::numeric
         END AS order_revenue_vnd
  FROM "${SCHEMA}"."fact_don_hang_moi_nhat" o
  JOIN "${SCHEMA}"."fact_don_hang_ct_moi_nhat" ct ON ct.order_id = o.order_id
  LEFT JOIN odc ON odc.order_id = o.order_id
  LEFT JOIN "${SCHEMA}"."dim_spu" d ON d.spu_key = ct.spu_key
  WHERE o.trang_thai_ten NOT IN ('canceled','returned')
)
SELECT
  (SELECT max(l.lan_tai) FROM "${SCHEMA}"."lich_su_nap" l WHERE l.bang = 'fact_don_hang') AS lan_tai,
  ngay,
  kho,
  sku,
  spu_key,
  size,
  count(DISTINCT order_id)::int AS don_chot,
  sum(so_luong)::numeric AS so_luong,
  sum(order_revenue_vnd)::numeric AS order_revenue_vnd,
  sum(order_revenue_vnd)::numeric AS revenue_truoc_hoan,
  0::numeric AS doanh_thu_hoan
FROM line
WHERE dv_ok
GROUP BY ngay, kho, sku, spu_key, size;
`;

async function main() {
  if (!ENV.SUPABASE_DB_URL) throw new Error('Thiếu SUPABASE_DB_URL');
  if (SCHEMA !== 'global') throw new Error(`Chỉ chạy schema global (DB_SCHEMA=${SCHEMA})`);

  const c = new Client({ connectionString: ENV.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false } });
  await c.connect();
  await c.query(SQL);
  const chk = await c.query(`
    SELECT count(*)::int AS rows,
           coalesce(sum(order_revenue_vnd),0)::bigint AS dt
    FROM "${SCHEMA}"."fact_doanh_thu_moi_nhat"
    WHERE ngay >= (CURRENT_DATE - INTERVAL '7 days')::date`);
  console.log('fact_doanh_thu_moi_nhat ← đơn hàng OK. 7 ngày gần nhất:', chk.rows[0]);
  await c.end();
}

if (require.main === module) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}

module.exports = { main };