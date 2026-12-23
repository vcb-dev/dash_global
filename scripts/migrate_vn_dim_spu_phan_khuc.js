#!/usr/bin/env node
/**
 * vietnam.dim_spu: sửa số bán 30 ngày bị cộng trùng.
 * Bản cũ JOIN dòng đơn với dim_product theo SPU → mã có N sản phẩm trên Sapo bị nhân số bán N lần
 * (D0001: bán 646 ghi thành 28.614) nên phân khúc bị đẩy lên. Bản mới tính như trang Tồn kho cuối kỳ:
 *  - Số bán lấy từ fact_doanh_thu_moi_nhat, gộp mọi kho.
 *  - 30 ngày; «(CHẾ TÁC)» bán ở kho chế tác 60 ngày; không bán trong hạn thì xét đủ 60 ngày ở mọi kho.
 *  - ≥30 bán chạy, 10–29 thường, 1–9 chậm, 0 = tồn xấu (mã tạo chưa đủ 30/60 ngày = Hàng mới).
 * Tạo lại mv_order_dt_clean (phụ thuộc dim_spu). 1 transaction; mặc định CHẠY THỬ rồi ROLLBACK, --ghi mới lưu.
 */
const path = require('path');
process.chdir(path.join(__dirname, '..', 'be'));
require(path.join(__dirname, '..', 'be', 'node_modules', 'dotenv')).config({ quiet: true });
const { runWithSchema } = require(path.join(__dirname, '..', 'be', 'lib', 'db.js'));
const queries = require(path.join(__dirname, '..', 'be', 'lib', 'queries.js'));
const { Client } = require(path.join(__dirname, '..', 'be', 'node_modules', 'pg'));

const GHI = process.argv.includes('--ghi');

function rep(s, from, to) {
  if (s.split(from).length !== 2) throw new Error('Không tìm thấy đúng 1 chỗ: ' + from.slice(0, 80));
  return s.replace(from, () => to);
}

const AGG = `WITH ten AS (
         SELECT s.spu, max(s.name) AS name
           FROM ( SELECT p0.spu, p0.name FROM vietnam.dim_product p0
                UNION
                 SELECT v0.spu, p0.name
                   FROM vietnam.dim_variant v0
                     JOIN vietnam.dim_product p0 ON p0.product_key = v0.product_key
                  WHERE v0.spu IS NOT NULL AND btrim(v0.spu) <> '') s
          GROUP BY s.spu
        ), ban AS (
         SELECT f.spu_key AS spu,
            COALESCE(
              NULLIF(sum(CASE WHEN f.ngay >= CURRENT_DATE - (CASE WHEN f.kho ~* 'chế[[:space:]]*tác|che[[:space:]]*tac'
                THEN vietnam.phan_khuc_ban_ngay(ten.name) ELSE 30 END) THEN f.so_luong ELSE 0 END), 0),
              sum(CASE WHEN f.ngay >= CURRENT_DATE - vietnam.phan_khuc_ban_ngay(ten.name) THEN f.so_luong ELSE 0 END),
              0)::numeric AS sl_30
           FROM vietnam.fact_doanh_thu_moi_nhat f
             LEFT JOIN ten ON ten.spu = f.spu_key
          WHERE f.ngay BETWEEN CURRENT_DATE - 60 AND CURRENT_DATE
          GROUP BY f.spu_key
        ), dau AS (
         SELECT ol.spu, min(ol.date_key) FILTER (WHERE o.cancelled_at IS NULL) AS min_date
           FROM vietnam.fact_order_line ol
             LEFT JOIN vietnam.fact_order o ON o.order_key = ol.order_key
          WHERE ol.spu IS NOT NULL
          GROUP BY ol.spu
        ), agg AS (
         SELECT COALESCE(ban.spu, dau.spu) AS spu, COALESCE(ban.sl_30, 0) AS sl_30, dau.min_date
           FROM ban FULL JOIN dau ON dau.spu = ban.spu
        )
`;

const SO_SANH = `SELECT phan_khuc, count(*)::int AS so_ma, sum(sl_30_ngay)::float AS sl FROM vietnam.dim_spu GROUP BY 1 ORDER BY 2 DESC`;

(async () => {
  const c = new Client({ connectionString: process.env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false } });
  await c.connect();
  try {
    let def = (await c.query("select pg_get_viewdef('vietnam.dim_spu'::regclass) d")).rows[0].d.trim().replace(/;$/, '');
    if (/fact_doanh_thu_moi_nhat f/.test(def)) {
      console.log('dim_spu đã là bản mới — bỏ qua');
      return;
    }
    const i = def.indexOf(' SELECT p.spu AS spu_key,');
    if (!/^WITH agg AS/.test(def) || i < 0) throw new Error('Định nghĩa dim_spu khác dự kiến');
    def = AGG + def.slice(i);
    def = rep(def, '(max(a.sl_30) <= (30)::numeric)', '(max(a.sl_30) < (30)::numeric)');
    // Mã tạo đúng 30/60 ngày trước đã đủ tuổi (khớp trang Tồn kho và chốt kỳ).
    def = rep(def, "WHEN ((min(p.created_at))::date >= ((CURRENT_DATE - ((vietnam.phan_khuc_ban_ngay(", "WHEN ((min(p.created_at))::date > ((CURRENT_DATE - ((vietnam.phan_khuc_ban_ngay(");
    const odc = await runWithSchema('vietnam', async () => queries.mvOrderDtCleanDDL());

    const cot = `select string_agg(attname||':'||format_type(atttypid,atttypmod), ',' order by attnum) c from pg_attribute where attrelid='vietnam.dim_spu'::regclass and attnum>0 and not attisdropped`;
    const cotCu = (await c.query(cot)).rows[0].c;
    const odcCu = (await c.query('select count(*)::int n, sum(rev_ok)::float ok from vietnam.mv_order_dt_clean')).rows[0];
    console.log('TRƯỚC'); console.table((await c.query(SO_SANH)).rows);

    await c.query('BEGIN');
    await c.query("SET LOCAL statement_timeout = '300000'");
    await c.query("SET LOCAL lock_timeout = '20000'");
    await c.query('CREATE TEMP TABLE dim_cu ON COMMIT DROP AS SELECT * FROM vietnam.dim_spu');
    await c.query('DROP MATERIALIZED VIEW vietnam.mv_order_dt_clean');
    await c.query('DROP MATERIALIZED VIEW vietnam.dim_spu');
    await c.query(`CREATE MATERIALIZED VIEW vietnam.dim_spu AS\n${def}`);
    await c.query('CREATE UNIQUE INDEX vn_dim_spu_spu ON vietnam.dim_spu USING btree (spu_key)');
    await c.query(odc.create);
    await c.query(odc.index);
    await c.query('ANALYZE vietnam.dim_spu');
    await c.query('ANALYZE vietnam.mv_order_dt_clean');

    console.log('SAU'); console.table((await c.query(SO_SANH)).rows);
    const cotMoi = (await c.query(cot)).rows[0].c;
    const odcMoi = (await c.query('select count(*)::int n, sum(rev_ok)::float ok from vietnam.mv_order_dt_clean')).rows[0];
    const khac = (await c.query(`SELECT
        count(*) FILTER (WHERE m.spu_key IS NULL OR o.spu_key IS NULL)::int AS lech_ma,
        count(*) FILTER (WHERE (to_jsonb(o) - 'phan_khuc' - 'sl_30_ngay') IS DISTINCT FROM (to_jsonb(m) - 'phan_khuc' - 'sl_30_ngay'))::int AS lech_cot_khac,
        count(*) FILTER (WHERE o.phan_khuc IS DISTINCT FROM m.phan_khuc)::int AS doi_phan_khuc,
        count(*) FILTER (WHERE (o.phan_khuc IN ('Mã trung gian','Dịch vụ/Đặt hàng','Xi')) IS DISTINCT FROM (m.phan_khuc IN ('Mã trung gian','Dịch vụ/Đặt hàng','Xi')))::int AS doi_nhom_dac_biet
      FROM dim_cu o FULL JOIN vietnam.dim_spu m USING (spu_key)`)).rows[0];
    console.log(khac, 'cột giống:', cotCu === cotMoi, '| mv_order_dt_clean', odcCu, '→', odcMoi);
    if (cotCu !== cotMoi || khac.lech_ma || khac.lech_cot_khac || khac.doi_nhom_dac_biet) throw new Error('Kiểm tra không đạt');
    await c.query(GHI ? 'COMMIT' : 'ROLLBACK');
    console.log(GHI ? 'ĐÃ GHI' : 'CHẠY THỬ — đã rollback, thêm --ghi để lưu');
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    console.error('LỖI (đã rollback):', e.message);
    process.exitCode = 1;
  } finally {
    await c.end();
  }
  process.exit(process.exitCode || 0);
})();
