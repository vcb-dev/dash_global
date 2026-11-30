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
  const fq = (t) => `"${S}"."${t}"`;
  const r = await c.query(`
    WITH ref AS (SELECT max(ngay)::date AS ngay_chot FROM ${fq('fact_ton_kho_moi_nhat')}),
    ban AS (
      SELECT f.spu_key, coalesce(sum(f.so_luong), 0)::float AS sl
      FROM ${fq('fact_doanh_thu_moi_nhat')} f, ref
      WHERE f.ngay BETWEEN GREATEST(ref.ngay_chot - 29, date_trunc('month', ref.ngay_chot)::date)
                       AND ref.ngay_chot
      GROUP BY f.spu_key
    ),
    first_import AS (
      SELECT spu_key, min(ngay) FILTER (WHERE coalesce(import_qty, 0) <> 0)::date AS ngay_nhap_dau
      FROM ${fq('fact_ton_kho_moi_nhat')}
      GROUP BY spu_key
    )
    SELECT d.spu_key,
           left(coalesce(d.ten_san_pham, ''), 70) AS ten,
           d.loai_ma,
           d.ngay_tao_ma::text,
           fi.ngay_nhap_dau::text,
           coalesce(b.sl, 0) AS sl_cua_so,
           ref.ngay_chot::text,
           GREATEST(ref.ngay_chot - 29, date_trunc('month', ref.ngay_chot)::date)::text AS cua_so_tu,
           CASE
             WHEN fi.ngay_nhap_dau IS NOT NULL
               AND fi.ngay_nhap_dau >= GREATEST(ref.ngay_chot - 29, date_trunc('month', ref.ngay_chot)::date)
               THEN 'nhập lần đầu trong cửa sổ'
             WHEN d.ngay_tao_ma IS NOT NULL
               AND d.ngay_tao_ma >= GREATEST(ref.ngay_chot - 29, date_trunc('month', ref.ngay_chot)::date)
               THEN 'ngày tạo mã trong cửa sổ'
             ELSE 'khác'
           END AS ly_do
    FROM ${fq('dim_spu')} d
    CROSS JOIN ref
    LEFT JOIN ban b ON b.spu_key = d.spu_key
    LEFT JOIN first_import fi ON fi.spu_key = d.spu_key
    WHERE d.phan_khuc = 'Hàng mới'
    ORDER BY fi.ngay_nhap_dau DESC NULLS LAST, d.ngay_tao_ma DESC NULLS LAST
    LIMIT 3`);
  console.log(JSON.stringify(r.rows, null, 2));
  await c.end();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
