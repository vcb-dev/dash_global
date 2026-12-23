/**
 * Thêm vào global.dim_spu các mã có bán trong kỳ nhưng chưa có danh mục (chỉ INSERT mã thiếu, không sửa mã đã có).
 * Tên: đơn Pancake → danh mục Sapo cùng mã. Chủng loại: theo chữ cái đầu (vietnam.spu_chung_loai).
 * Bỏ qua mã không ra dạng chữ + số (TL, VN… là lỗi tách SKU).
 * Usage: node scripts/them_dim_spu_global_thieu.js 2026-12-01 2026-12-21          (chỉ xem)
 *        node scripts/them_dim_spu_global_thieu.js 2026-12-01 2026-12-21 --ghi    (lưu)
 */
const path = require('path');
const fs = require('fs');
const { Client } = require(path.join(__dirname, '..', 'be', 'node_modules', 'pg'));

// Railway: SUPABASE_DB_URL có sẵn trong env; máy local: đọc be/.env
function dbUrl() {
  if (process.env.SUPABASE_DB_URL) return process.env.SUPABASE_DB_URL;
  const f = path.join(__dirname, '..', 'be', '.env');
  const m = fs.existsSync(f) && fs.readFileSync(f, 'utf8').match(/^\s*SUPABASE_DB_URL\s*=\s*(.*)$/m);
  if (!m) throw new Error('Thiếu SUPABASE_DB_URL');
  return m[1].trim().replace(/^["']|["']$/g, '');
}

const ghi = process.argv.includes('--ghi');
const [from, to] = process.argv.slice(2).filter((a) => /^\d{4}-\d{2}-\d{2}$/.test(a));
if (!from || !to) {
  console.error('Cần <từ ngày> <đến ngày>');
  process.exit(1);
}

(async () => {
  const c = new Client({ connectionString: dbUrl(), ssl: { rejectUnauthorized: false } });
  await c.connect();
  let rows = [];
  try {
    await c.query('BEGIN');
    const r = await c.query(
      `
      WITH ref AS (SELECT max(ngay) AS d FROM global.fact_ton_kho_moi_nhat),
      thieu AS (
        SELECT f.spu_key FROM global.fact_doanh_thu_moi_nhat f
        LEFT JOIN global.dim_spu d ON d.spu_key = f.spu_key
        WHERE d.spu_key IS NULL AND f.ngay BETWEEN $1::date AND $2::date
          AND f.spu_key ~ '^[A-Z]{1,3}[0-9]{3,}$'
        GROUP BY 1
      ),
      ban AS (
        SELECT f.spu_key, sum(f.so_luong) AS sl
        FROM global.fact_doanh_thu_moi_nhat f JOIN thieu USING (spu_key), ref
        WHERE f.ngay BETWEEN ref.d - 29 AND ref.d GROUP BY 1
      ),
      ten AS (
        SELECT DISTINCT ON (ct.spu_key) ct.spu_key, btrim(ct.ten_san_pham) AS ten
        FROM global.fact_don_hang_ct_moi_nhat ct JOIN thieu USING (spu_key)
        WHERE btrim(coalesce(ct.ten_san_pham,'')) <> ''
        ORDER BY ct.spu_key, ct.ngay DESC
      )
      INSERT INTO global.dim_spu
        (spu_key, ten_san_pham, chung_loai, loai_ma, ngay_tao_ma, active, spunew, loai_tru_doanh_thu,
         sl_30_ngay, ngay_chot_phan_khuc, phan_khuc)
      SELECT t.spu_key, coalesce(ten.ten, v.ten_san_pham, t.spu_key), vietnam.spu_chung_loai(t.spu_key),
             'Sản phẩm', v.ngay_tao_ma, true, t.spu_key, false,
             coalesce(b.sl,0), ref.d,
             CASE WHEN coalesce(b.sl,0) >= 30 THEN 'Bán chạy'
                  WHEN coalesce(b.sl,0) >= 10 THEN 'Bán thường'
                  WHEN coalesce(b.sl,0) > 0 THEN 'Bán chậm'
                  WHEN v.ngay_tao_ma >= ref.d - 29 THEN 'Hàng mới'
                  ELSE 'Tồn xấu' END
      FROM thieu t CROSS JOIN ref
      LEFT JOIN ban b USING (spu_key) LEFT JOIN ten USING (spu_key)
      LEFT JOIN vietnam.dim_spu v ON v.spu_key = t.spu_key
      ON CONFLICT (spu_key) DO NOTHING
      RETURNING spu_key, left(ten_san_pham,60) AS ten, chung_loai, ngay_tao_ma::text, sl_30_ngay::float AS sl30, phan_khuc`,
      [from, to]
    );
    rows = r.rows;
    await c.query(ghi ? 'COMMIT' : 'ROLLBACK');
  } finally {
    await c.end();
  }
  console.table(rows);
  console.log(ghi ? `Đã thêm ${rows.length} mã` : `Chỉ xem: sẽ thêm ${rows.length} mã (chạy lại với --ghi để lưu)`);
  process.exit(0);
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
