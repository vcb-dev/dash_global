#!/usr/bin/env node
/**
 * vietnam.dim_spu:
 *  - SPU lấy cả theo SKU biến thể (vd biến thể N0082-*, sản phẩm Sapo ghi N00820) → mã vẫn có trong danh mục, vẫn tính tồn.
 *  - Mã trong spu_loai_tru_doanh_thu lý do «SL bán âm»: vẫn loai_tru_doanh_thu (bỏ khỏi DT)
 *    nhưng giữ phân khúc thật và loai_tru_ton = false (vẫn tính tồn).
 *  - Cột mới loai_tru_ton: mã bị bỏ khỏi tồn (các lý do khác trong danh sách loại trừ).
 * Tạo lại mv_order_dt_clean (phụ thuộc dim_spu). Chạy trong 1 transaction; --dry để chỉ in SQL.
 */
const path = require('path');
process.chdir(path.join(__dirname, '..', 'be'));
require(path.join(__dirname, '..', 'be', 'node_modules', 'dotenv')).config({ quiet: true });
const { dbQuery, runWithSchema } = require(path.join(__dirname, '..', 'be', 'lib', 'db.js'));
const queries = require(path.join(__dirname, '..', 'be', 'lib', 'queries.js'));

const SL_AM = "SL bán âm (trả > bán)";

function rep(s, from, to) {
  if (s.split(from).length !== 2) throw new Error('Không tìm thấy đúng 1 chỗ: ' + from.slice(0, 80));
  return s.replace(from, to);
}

(async () => {
  let def = (await dbQuery("select pg_get_viewdef('vietnam.dim_spu'::regclass) d")).rows[0].d.trim().replace(/;$/, '');
  if (/loai_tru_ton/.test(def)) {
    console.log('dim_spu đã có loai_tru_ton — bỏ qua');
    process.exit(0);
  }
  const ltSub = 'SELECT spu_loai_tru_doanh_thu.spu_key\n               FROM vietnam.spu_loai_tru_doanh_thu';
  // 1) Nguồn SPU: sản phẩm + SKU biến thể
  def = rep(
    def,
    'FROM (vietnam.dim_product p\n     LEFT JOIN agg a ON ((a.spu = p.spu)))',
    `FROM (( SELECT p0.spu, p0.name, p0.created_at, p0.product_type, p0.status
           FROM vietnam.dim_product p0
        UNION
         SELECT v0.spu, p0.name, p0.created_at, p0.product_type, p0.status
           FROM (vietnam.dim_variant v0
             JOIN vietnam.dim_product p0 ON ((p0.product_key = v0.product_key)))
          WHERE ((v0.spu IS NOT NULL) AND (btrim(v0.spu) <> ''::text))) p
     LEFT JOIN agg a ON ((a.spu = p.spu)))`
  );
  // 2) Phân khúc DV: bỏ qua lý do «SL bán âm»
  def = rep(
    def,
    `OR bool_or((p.spu IN ( ${ltSub})))) THEN 'Dịch vụ/Đặt hàng'::text`,
    `OR bool_or((p.spu IN ( ${ltSub}
              WHERE (spu_loai_tru_doanh_thu.ly_do IS DISTINCT FROM '${SL_AM}'::text))))) THEN 'Dịch vụ/Đặt hàng'::text`
  );
  // 3) Cột loai_tru_ton
  def = rep(
    def,
    'AS loai_tru_doanh_thu\n',
    `AS loai_tru_doanh_thu,
    COALESCE(bool_or((p.spu IN ( ${ltSub}
          WHERE (spu_loai_tru_doanh_thu.ly_do IS DISTINCT FROM '${SL_AM}'::text)))), false) AS loai_tru_ton
`
  );
  const odc = await runWithSchema('vietnam', async () => queries.mvOrderDtCleanDDL());
  const sql = [
    'BEGIN',
    "SET LOCAL statement_timeout = '900000'",
    'DROP MATERIALIZED VIEW vietnam.mv_order_dt_clean',
    'DROP MATERIALIZED VIEW vietnam.dim_spu',
    `CREATE MATERIALIZED VIEW vietnam.dim_spu AS\n${def}`,
    'CREATE UNIQUE INDEX vn_dim_spu_spu ON vietnam.dim_spu USING btree (spu_key)',
    odc.create,
    odc.index,
    'COMMIT',
  ];
  if (process.argv.includes('--dry')) {
    console.log(sql.join(';\n\n'));
    process.exit(0);
  }
  const { Client } = require(path.join(__dirname, '..', 'be', 'node_modules', 'pg'));
  const c = new Client({ connectionString: process.env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false } });
  await c.connect();
  try {
    for (const s of sql) await c.query(s);
    console.log('OK: dim_spu + mv_order_dt_clean tạo lại');
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    console.error('FAIL (đã rollback):', e.message);
    process.exitCode = 1;
  } finally {
    await c.end();
  }
  process.exit(process.exitCode || 0);
})();
