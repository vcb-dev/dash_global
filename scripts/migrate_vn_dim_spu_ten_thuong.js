#!/usr/bin/env node
/**
 * vietnam.dim_spu: mã thường (chữ + 0xxx) đang mang tên «(CHẾ TÁC)» của một biến thể làm riêng
 * → dùng tên thường bán nhiều nhất trên đơn Sapo, nếu mã đó chủ yếu bán dưới tên thường.
 * Mã khác giữ nguyên max(name). Dựng bản mới bên cạnh rồi đổi tên trong 1 transaction nên web chỉ chờ rất ngắn.
 * Usage: node scripts/migrate_vn_dim_spu_ten_thuong.js        (chỉ xem mã nào đổi)
 *        node scripts/migrate_vn_dim_spu_ten_thuong.js --ghi  (lưu)
 */
const path = require('path');
const BE = path.join(__dirname, '..', 'be');
process.chdir(BE);
require(path.join(BE, 'node_modules', 'dotenv')).config({ quiet: true });
const { Client } = require(path.join(BE, 'node_modules', 'pg'));

const CT = `~* 'ch[ếe][[:space:]]*t[áa]c'`;

function rep(s, from, to) {
  if (s.split(from).length !== 2) throw new Error('Không tìm thấy đúng 1 chỗ: ' + from.slice(0, 80));
  return s.split(from).join(to);
}

function dinhNghiaMoi(cu) {
  let def = cu.trim().replace(/;$/, '');
  def = rep(
    def,
    'WITH ten AS (\n         SELECT s.spu,\n            max(s.name) AS name\n',
    `WITH ten_ban AS (
         SELECT ol.spu, btrim(ol.title) AS name, sum(ol.quantity) AS sl
           FROM vietnam.fact_order_line ol
             JOIN vietnam.fact_order o ON o.order_key = ol.order_key
          WHERE o.cancelled_at IS NULL AND ol.spu ~ '^[A-Z]+0[0-9]{3}$' AND btrim(ol.title) <> ''
          GROUP BY 1, 2
        ), ten_thuong AS (
         SELECT t.spu, (array_agg(t.name ORDER BY t.sl DESC, t.name) FILTER (WHERE t.name !${CT}))[1] AS name
           FROM ten_ban t
          GROUP BY t.spu
         HAVING coalesce(sum(t.sl) FILTER (WHERE t.name !${CT}), 0) > coalesce(sum(t.sl) FILTER (WHERE t.name ${CT}), 0)
        ), ten AS (
         SELECT s.spu,
            CASE WHEN max(s.name) ${CT}
              THEN coalesce((SELECT tt.name FROM ten_thuong tt WHERE tt.spu = s.spu), max(s.name))
              ELSE max(s.name) END AS name
`
  );
  def = rep(def, 'max(p.name) AS ten_san_pham', 'max(tn.name) AS ten_san_pham');
  def = rep(def, 'vietnam.phan_khuc_ban_ngay(max(p.name))', 'vietnam.phan_khuc_ban_ngay(max(tn.name))');
  def = rep(def, 'LEFT JOIN agg a ON ((a.spu = p.spu)))', 'LEFT JOIN agg a ON ((a.spu = p.spu)) LEFT JOIN ten tn ON tn.spu = p.spu)');
  return def;
}

(async () => {
  const ghi = process.argv.includes('--ghi');
  const c = new Client({ connectionString: process.env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false } });
  await c.connect();
  try {
    const q = async (s) => (await c.query(s)).rows;
    const cu = (await q("SELECT pg_get_viewdef('vietnam.dim_spu'::regclass) d"))[0].d;
    if (/ten_thuong/.test(cu)) {
      console.log('dim_spu đã lấy tên thường — bỏ qua');
      return;
    }
    const def = dinhNghiaMoi(cu);
    const odc = (await q("SELECT pg_get_viewdef('vietnam.mv_order_dt_clean'::regclass) d"))[0].d.trim().replace(/;$/, '');
    const idx = await q(
      "SELECT tablename t, indexname n, indexdef d FROM pg_indexes WHERE schemaname='vietnam' AND tablename IN ('dim_spu','mv_order_dt_clean')"
    );
    const soSanh = (moi) => `
      SELECT coalesce(a.spu_key, b.spu_key) AS spu, a.ten_san_pham AS ten_cu, b.ten_san_pham AS ten_moi,
             a.phan_khuc AS pk_cu, b.phan_khuc AS pk_moi, a.sl_30_ngay::float AS sl_cu, b.sl_30_ngay::float AS sl_moi,
             (to_jsonb(a) - 'ten_san_pham' - 'phan_khuc' - 'sl_30_ngay') IS DISTINCT FROM (to_jsonb(b) - 'ten_san_pham' - 'phan_khuc' - 'sl_30_ngay') AS cot_khac
      FROM vietnam.dim_spu a FULL JOIN ${moi} b ON b.spu_key = a.spu_key
      WHERE to_jsonb(a) IS DISTINCT FROM to_jsonb(b) ORDER BY 1`;
    await c.query(ghi ? 'BEGIN' : 'BEGIN READ ONLY');
    await c.query("SET LOCAL statement_timeout = '300000'");
    const t0 = Date.now();
    if (!ghi) {
      const r = await q(soSanh(`(${def})`));
      console.table(r.map((x) => ({ ...x, ten_cu: (x.ten_cu || '').slice(0, 34), ten_moi: (x.ten_moi || '').slice(0, 48) })));
      console.log(`Chỉ xem: ${r.length} mã khác, ${Date.now() - t0} ms. Chỉ số: ${idx.map((i) => i.n).join(', ')}`);
      await c.query('ROLLBACK');
      return;
    }
    await c.query(`CREATE MATERIALIZED VIEW vietnam.dim_spu_moi AS\n${def}`);
    const r = await q(soSanh('vietnam.dim_spu_moi'));
    const mongDoi = Number((process.argv.find((a) => a.startsWith('--so-ma=')) || '').slice(8));
    if (r.length !== mongDoi || r.some((x) => x.cot_khac)) throw new Error(`Số mã đổi ${r.length} khác dự kiến ${mongDoi}`);
    await c.query(`CREATE MATERIALIZED VIEW vietnam.mv_order_dt_clean_moi AS\n${odc.replace(/vietnam\.dim_spu\b(?!\.)/g, 'vietnam.dim_spu_moi')}`);
    const phuThuoc = await q(
      "SELECT DISTINCT d.refobjid::regclass::text t FROM pg_depend d JOIN pg_rewrite w ON w.oid = d.objid WHERE w.ev_class = 'vietnam.mv_order_dt_clean_moi'::regclass AND d.refobjid::regclass::text ~ 'dim_spu'"
    );
    if (phuThuoc.length !== 1 || !/dim_spu_moi$/.test(phuThuoc[0].t)) throw new Error('mv_order_dt_clean_moi chưa trỏ đúng dim_spu_moi');
    for (const i of idx) await c.query(i.d.replace(i.n, `${i.n}_moi`).replace(`vietnam.${i.t} `, `vietnam.${i.t}_moi `));
    await c.query("SET LOCAL lock_timeout = '20s'");
    await c.query('DROP MATERIALIZED VIEW vietnam.mv_order_dt_clean');
    await c.query('DROP MATERIALIZED VIEW vietnam.dim_spu');
    await c.query('ALTER MATERIALIZED VIEW vietnam.dim_spu_moi RENAME TO dim_spu');
    await c.query('ALTER MATERIALIZED VIEW vietnam.mv_order_dt_clean_moi RENAME TO mv_order_dt_clean');
    for (const i of idx) await c.query(`ALTER INDEX vietnam."${i.n}_moi" RENAME TO "${i.n}"`);
    await c.query('COMMIT');
    await c.query('ANALYZE vietnam.dim_spu');
    await c.query('ANALYZE vietnam.mv_order_dt_clean');
    console.log(`Đã lưu: ${r.length} mã đổi, ${Date.now() - t0} ms`);
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    console.error('Chưa lưu gì (đã hủy):', e.message);
    process.exitCode = 1;
  } finally {
    await c.end();
  }
})();
