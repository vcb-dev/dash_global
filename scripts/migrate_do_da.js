#!/usr/bin/env node
/**
 * Dựng schema `do_da`: thị trường Đồ da = 2 kho Sapo «Kho Đồ Da» và «Vân Phong Các VAT».
 *
 * Là bản song song của schema `vietnam` (cùng tên bảng, cùng cột), chỉ chứa đơn và tồn của 2 kho này.
 * Chỉ ĐỌC từ `vietnam`, không sửa gì ở `vietnam` / `global`. Định nghĩa lấy thẳng từ bản đang chạy của `vietnam`,
 * riêng dim_spu, kho_loai_tru, fact_po và cách nhận hàng 60 ngày là của Đồ da.
 *
 *   node scripts/migrate_do_da.js          # chạy thử, in số rồi hủy
 *   node scripts/migrate_do_da.js --ghi    # tạo thật (tạo lại từ đầu, giữ nguyên snapshot_ton_xau)
 *
 * Sau mỗi lần nạp Sapo: node scripts/refresh_do_da.js
 */
const fs = require('fs');
const path = require('path');
const { Client } = require(path.join(__dirname, '..', 'be', 'node_modules', 'pg'));

const GHI = process.argv.includes('--ghi');
const KHO = `('Kho Đồ Da', 'Vân Phong Các VAT')`;

/** Bản lưu, xếp theo thứ tự phụ thuộc — cũng là thứ tự làm mới. */
const MATVIEW = [
  'fact_order', 'fact_order_line', 'fact_inventory', 'fact_stock_move',
  'fact_ton_hien_tai', 'fact_kho_ngay', 'mv_fact_ton_kho', 'mv_fact_doanh_thu_raw',
  'mv_fact_don_hang', 'mv_fact_don_hang_ct', 'dim_spu', 'mv_order_dt_clean',
];

const LA_THIET_KE = `~* '\\(\\s*thi[ếe]t\\s*k[ếe]\\s*\\)'`;
const TRONG_KHO = `(SELECT location_key FROM vietnam.dim_location WHERE name IN ${KHO})`;

const DIM_SPU = `
WITH ma AS (
  SELECT DISTINCT spu FROM do_da.fact_order_line WHERE btrim(coalesce(spu, '')) <> ''
  UNION SELECT DISTINCT spu_key FROM do_da.mv_fact_ton_kho WHERE btrim(coalesce(spu_key, '')) <> '' AND inventory_qty <> 0 -- Sapo ghi cả dòng tồn 0 của mọi mã trang sức
), sp AS (
  SELECT p0.spu, p0.name, p0.created_at, p0.product_type, p0.status FROM vietnam.dim_product p0
  UNION
  SELECT v0.spu, p0.name, p0.created_at, p0.product_type, p0.status
  FROM vietnam.dim_variant v0 JOIN vietnam.dim_product p0 ON p0.product_key = v0.product_key
), ten_ban AS (
  SELECT ol.spu, btrim(ol.title) AS name, sum(ol.quantity) AS sl
  FROM do_da.fact_order_line ol JOIN do_da.fact_order o ON o.order_key = ol.order_key
  WHERE o.cancelled_at IS NULL AND btrim(coalesce(ol.title, '')) <> ''
  GROUP BY 1, 2
), ten_thuong AS ( -- mã thường có vài chiếc khách đặt thiết kế riêng: lấy tên thường
  SELECT spu, (array_agg(name ORDER BY sl DESC, name) FILTER (WHERE NOT name ${LA_THIET_KE}))[1] AS name
  FROM ten_ban GROUP BY spu
  HAVING coalesce(sum(sl) FILTER (WHERE NOT name ${LA_THIET_KE}), 0) > coalesce(sum(sl) FILTER (WHERE name ${LA_THIET_KE}), 0)
), gop AS (
  SELECT ma.spu,
         coalesce(max(sp.name), (SELECT max(t.name) FROM ten_ban t WHERE t.spu = ma.spu)) AS ten_goc,
         min(sp.created_at)::date AS ngay_tao, max(sp.product_type) AS loai, bool_or(sp.status = 'active') AS active
  FROM ma LEFT JOIN sp ON sp.spu = ma.spu GROUP BY ma.spu
), g AS (
  SELECT gop.*, CASE WHEN gop.ten_goc ${LA_THIET_KE} THEN coalesce(tt.name, gop.ten_goc) ELSE gop.ten_goc END AS ten
  FROM gop LEFT JOIN ten_thuong tt ON tt.spu = gop.spu
), ban AS (
  SELECT f.spu_key AS spu, sum(f.so_luong) AS sl_30
  FROM do_da.fact_doanh_thu_moi_nhat f JOIN g ON g.spu = f.spu_key
  WHERE f.ngay >= CURRENT_DATE - do_da.phan_khuc_ban_ngay(g.ten) AND f.ngay <= CURRENT_DATE
  GROUP BY 1
), dau AS (
  SELECT ol.spu, min(ol.date_key) AS d FROM do_da.fact_order_line ol JOIN do_da.fact_order o ON o.order_key = ol.order_key
  WHERE o.cancelled_at IS NULL GROUP BY 1
), x AS (
  SELECT g.*, coalesce(ban.sl_30, 0) AS sl_30, dau.d AS ngay_ban_dau,
         (g.loai ~* '^(spa|dịch vụ)' OR g.ten ~* '^dịch vụ' OR upper(g.spu) IN ('HANGBAOHANH', 'KHACTEN', 'SUACHUA', 'DAPTEN', 'SPAO')) IS TRUE AS dich_vu,
         (g.ten ~* '^(hộp|túi vải|túi giấy)' OR g.loai ~* '^công cụ') IS TRUE AS bao_bi,
         EXISTS (SELECT 1 FROM vietnam.spu_loai_tru_doanh_thu l WHERE l.spu_key = g.spu) AS loai_tru
  FROM g LEFT JOIN ban ON ban.spu = g.spu LEFT JOIN dau ON dau.spu = g.spu
)
SELECT x.spu AS spu_key, x.ten AS ten_san_pham,
  CASE
    WHEN x.dich_vu OR x.bao_bi THEN 'Đồ da khác'
    WHEN x.loai ~* '^túi xách nữ' THEN 'Túi xách nữ'
    WHEN x.loai ~* '^(túi xách nam|túi đựng|balo)' THEN 'Túi nam, balo'
    WHEN x.loai ~* '^ví' THEN 'Ví'
    WHEN x.loai ~* '^thắt lưng' THEN 'Thắt lưng'
    WHEN x.loai ~* '^dây đồng hồ' THEN 'Dây đồng hồ'
    WHEN x.loai ~* '^charm da' THEN 'Charm da'
    WHEN x.loai ~* '^bao ' THEN 'Bao da'
    WHEN x.loai ~ '>>' THEN 'Trang sức'
    WHEN x.ten ~* 'túi (xách|cầm tay) nam|clutch nam|balo' THEN 'Túi nam, balo'
    WHEN x.ten ~* 'túi xách|clutch' THEN 'Túi xách nữ'
    WHEN x.ten ~* 'dây lưng|thắt lưng' THEN 'Thắt lưng'
    WHEN x.ten ~* 'dây đồng hồ' THEN 'Dây đồng hồ'
    WHEN x.ten ~* 'charm' THEN 'Charm da'
    WHEN x.ten ~* 'bao da|bao airtag|ốp (lưng|gập)|thẻ da' THEN 'Bao da'
    WHEN x.ten ~* '(^|\\s)ví\\s|card holder' THEN 'Ví'
    WHEN x.ten ~* 'khăn' THEN 'Khăn lụa'
    ELSE 'Đồ da khác' END AS chung_loai,
  CASE WHEN x.bao_bi THEN 'Hộp/Phụ kiện' ELSE 'Sản phẩm' END AS loai_ma,
  x.ngay_tao AS ngay_tao_ma, x.ngay_ban_dau,
  CASE WHEN x.ngay_tao >= CURRENT_DATE - 30 AND NOT EXISTS (
         SELECT 1 FROM do_da.fact_ton_kho_moi_nhat t WHERE t.spu_key = x.spu AND t.ngay < x.ngay_tao AND coalesce(t.inventory_qty, 0) > 0)
       THEN 'Mã mới' ELSE 'Mã cũ' END AS ma_cu_moi,
  CASE WHEN x.active THEN 'Trong danh mục' ELSE 'Ngoài danh mục' END AS trong_danh_muc,
  NULL::text AS spu_goc, x.loai AS chung_loai_pos,
  CASE
    WHEN upper(x.spu) LIKE 'MATRUNGGIAN%' THEN 'Mã trung gian'
    WHEN x.dich_vu OR x.loai_tru THEN 'Dịch vụ/Đặt hàng'
    WHEN x.sl_30 < 0 THEN 'Khác'
    WHEN x.sl_30 = 0 THEN CASE WHEN x.ngay_tao > CURRENT_DATE - do_da.phan_khuc_ban_ngay(x.ten) THEN 'Hàng mới' ELSE 'Tồn xấu' END
    WHEN x.sl_30 <= 9 THEN 'Bán chậm'
    WHEN x.sl_30 < 30 THEN 'Bán thường'
    ELSE 'Bán chạy' END AS phan_khuc,
  x.sl_30 AS sl_30_ngay, CURRENT_DATE AS ngay_chot_phan_khuc, NULL::text AS spunew, coalesce(x.active, false) AS active,
  NULL::numeric AS don_30_ngay, NULL::numeric AS don_huy_30_ngay, NULL::numeric AS don_tra_30_ngay,
  (x.dich_vu OR x.loai_tru) AS loai_tru_doanh_thu, (x.dich_vu OR x.loai_tru) AS loai_tru_ton
FROM x`;

function dbUrl() {
  if (process.env.SUPABASE_DB_URL) return process.env.SUPABASE_DB_URL;
  return fs.readFileSync(path.join(__dirname, '..', 'be', '.env'), 'utf8').match(/^\s*SUPABASE_DB_URL\s*=\s*(.+)\s*$/m)[1].trim();
}

async function main() {
  const c = new Client({ connectionString: dbUrl(), ssl: { rejectUnauthorized: false } });
  await c.connect();
  try {
    // Lấy định nghĩa đang chạy của vietnam, đổi tên schema.
    const sangDoDa = (s) => s.replace(/\bvietnam\./g, 'do_da.').replace(/;\s*$/, '');
    const def = async (ten) => {
      const r = await c.query(`SELECT pg_get_viewdef(to_regclass($1), true) AS d`, [`vietnam.${ten}`]);
      if (!r.rows[0].d) throw new Error(`Không thấy vietnam.${ten}`);
      return sangDoDa(r.rows[0].d);
    };
    await c.query('BEGIN');
    await c.query(`SET LOCAL statement_timeout = '300000'; SET LOCAL lock_timeout = '10000'`);
    await c.query('CREATE SCHEMA IF NOT EXISTS do_da');

    // Tạo lại từ đầu — chỉ trong do_da, giữ bảng snapshot_ton_xau.
    const cu = await c.query(`SELECT relname, relkind::text k FROM pg_class WHERE relnamespace = 'do_da'::regnamespace AND relkind IN ('v','m')`);
    for (const x of cu.rows) await c.query(`DROP ${x.k === 'm' ? 'MATERIALIZED VIEW' : 'VIEW'} IF EXISTS do_da."${x.relname}" CASCADE`);

    const view = (ten, sql) => c.query(`CREATE VIEW do_da.${ten} AS ${sql}`);
    const mat = async (ten, sql) => {
      await c.query(`CREATE MATERIALIZED VIEW do_da.${ten} AS ${sql}`);
      const ix = await c.query(`SELECT indexdef FROM pg_indexes WHERE schemaname = 'vietnam' AND tablename = $1`, [ten]);
      for (const { indexdef } of ix.rows) {
        await c.query(indexdef.replace(/INDEX \S+ ON vietnam\./, 'INDEX ON do_da.').replace(/\bvietnam\./g, 'do_da.'));
      }
      await c.query(`ANALYZE do_da.${ten}`);
    };

    await c.query(`CREATE OR REPLACE FUNCTION do_da.spu_la_che_tac(ten text) RETURNS boolean LANGUAGE sql IMMUTABLE AS
      $f$ SELECT coalesce(ten, '') ${LA_THIET_KE} $f$`);
    await c.query(`CREATE OR REPLACE FUNCTION do_da.phan_khuc_ban_ngay(ten text) RETURNS integer LANGUAGE sql IMMUTABLE AS
      $f$ SELECT CASE WHEN do_da.spu_la_che_tac(ten) THEN 60 ELSE 30 END $f$`);
    for (const fn of ['spu_chung_loai(text)', 'ten_ky_trong_thang(date)']) {
      const r = await c.query(`SELECT pg_get_functiondef($1::regprocedure) AS d`, [`vietnam.${fn}`]);
      await c.query(r.rows[0].d.replace(/\bvietnam\./g, 'do_da.'));
    }

    // Danh mục dùng chung với Việt Nam: đọc thẳng.
    for (const t of ['dim_location', 'dim_product', 'dim_variant', 'dim_customer', 'dim_date', 'spu_loai_tru_doanh_thu']) {
      await view(t, `SELECT * FROM vietnam.${t}`);
    }
    await view('kho_loai_tru', `SELECT name AS kho, 'Không phải kho Đồ da'::text AS ly_do FROM vietnam.dim_location WHERE name NOT IN ${KHO}`);

    await mat('fact_order', `SELECT * FROM vietnam.fact_order WHERE location_key IN ${TRONG_KHO}`);
    await mat('fact_order_line', `SELECT ol.* FROM vietnam.fact_order_line ol JOIN do_da.fact_order o ON o.order_key = ol.order_key`);
    await mat('fact_inventory', `SELECT * FROM vietnam.fact_inventory WHERE location_key IN ${TRONG_KHO}`);
    // Giữ cả phiếu khách trả của đơn Đồ da nhập về kho khác (để nhận đơn đổi); kho_loai_tru lo phần tồn.
    await mat('fact_stock_move', `SELECT m.* FROM vietnam.fact_stock_move m
      WHERE m.location_key IN ${TRONG_KHO}
         OR (m.loai = 'khach_tra' AND split_part(m.ma_phieu, '-R', 1) IN (SELECT order_name FROM do_da.fact_order))`);
    for (const m of ['fact_ton_hien_tai', 'fact_kho_ngay', 'mv_fact_ton_kho']) await mat(m, await def(m));
    await view('fact_ton_kho_moi_nhat', await def('fact_ton_kho_moi_nhat'));
    await mat('mv_fact_doanh_thu_raw', await def('mv_fact_doanh_thu_raw'));
    await view('fact_doanh_thu_moi_nhat', await def('fact_doanh_thu_moi_nhat'));
    for (const t of ['don_hang', 'don_hang_ct']) {
      await mat(`mv_fact_${t}`, await def(`mv_fact_${t}`));
      await view(`fact_${t}_moi_nhat`, await def(`fact_${t}_moi_nhat`));
    }
    await mat('dim_spu', DIM_SPU);
    await c.query('CREATE UNIQUE INDEX ON do_da.dim_spu (spu_key)').catch((e) => { throw new Error(`dim_spu trùng mã: ${e.message}`); });
    await view('fact_po', `SELECT * FROM vietnam.fact_po p WHERE p.spu_key IN (SELECT spu_key FROM do_da.dim_spu WHERE chung_loai <> 'Trang sức')`);
    await view('fact_po_moi_nhat', await def('fact_po_moi_nhat'));
    await mat('mv_order_dt_clean', await def('mv_order_dt_clean'));
    for (const v of ['dim_kho', 'dim_ky_snapshot', 'vw_spu_loai_tru_doanh_thu']) await view(v, await def(v));
    await c.query('CREATE TABLE IF NOT EXISTS do_da.snapshot_ton_xau (LIKE vietnam.snapshot_ton_xau INCLUDING ALL)');

    // In số để soát.
    const xem = async (ten, sql) => { console.log(`\n# ${ten}`); console.table((await c.query(sql)).rows); };
    await xem('Đơn', `SELECT kho, count(*)::int don, min(ngay)::text tu, max(ngay)::text den FROM do_da.fact_don_hang_moi_nhat GROUP BY 1`);
    await xem('Tồn mới nhất', `SELECT ngay::text, kho, sum(inventory_qty)::float ton, round(sum(inventory_value))::float gt
      FROM do_da.fact_ton_kho_moi_nhat WHERE ngay = (SELECT max(ngay) FROM do_da.fact_ton_kho_moi_nhat) GROUP BY 1, 2`);
    await xem('Nhóm hàng', `SELECT chung_loai, loai_ma, count(*)::int ma, count(*) FILTER (WHERE loai_tru_doanh_thu)::int bo, min(ten_san_pham) vd FROM do_da.dim_spu GROUP BY 1, 2 ORDER BY 3 DESC`);
    await xem('Mã không phải đồ da, bị bỏ, hoặc chưa rõ nhóm', `SELECT d.spu_key, left(d.ten_san_pham, 50) ten, d.chung_loai_pos pos, d.chung_loai, d.loai_ma, d.loai_tru_doanh_thu bo, f.sl, f.dt
      FROM do_da.dim_spu d LEFT JOIN (SELECT spu_key, sum(so_luong)::float sl, sum(order_revenue_vnd)::float dt FROM do_da.fact_doanh_thu_moi_nhat GROUP BY 1) f USING (spu_key)
      WHERE d.chung_loai IN ('Trang sức', 'Đồ da khác', 'Khăn lụa') OR d.loai_ma <> 'Sản phẩm' OR d.loai_tru_doanh_thu ORDER BY dt DESC NULLS LAST LIMIT 90`);
    await xem('Phân khúc', `SELECT phan_khuc, count(*)::int ma FROM do_da.dim_spu GROUP BY 1 ORDER BY 2 DESC`);

    await c.query(GHI ? 'COMMIT' : 'ROLLBACK');
    console.log(GHI ? '\nĐÃ TẠO schema do_da.' : '\nChạy thử, chưa ghi gì (thêm --ghi để tạo).');
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    await c.end();
  }
}

module.exports = { MATVIEW };
if (require.main === module) main().catch((e) => { console.error('[do_da] Lỗi:', e.message); process.exit(1); });
