/**
 * Lớp làm sạch + hướng dẫn Power BI: comment, dim_kho 3 kho, view không có lan_tai.
 * Usage: node scripts/apply_global_pbi_layer.js
 */
const fs = require('fs');
const path = require('path');
const { Client } = require(path.join(__dirname, '..', 'be', 'node_modules', 'pg'));

function loadEnv(p) {
  const e = { ...process.env };
  if (!fs.existsSync(p)) return e;
  fs.readFileSync(p, 'utf8')
    .split(/\r?\n/)
    .forEach((l) => {
      const m = l.match(/^\s*([^#=]+)=(.*)$/);
      if (m && e[m[1].trim()] === undefined) e[m[1].trim()] = m[2].trim();
    });
  return e;
}

const ENV = loadEnv(path.join(__dirname, '..', 'be', '.env'));
const SCHEMA = ENV.DB_SCHEMA || 'global';
const fq = (t) => `"${SCHEMA}"."${t}"`;

const SQL = [
  `COMMENT ON TABLE ${fq('fact_ton_kho')} IS 'Fact thô theo batch lan_tai — Power BI/Dash chỉ đọc fact_ton_kho_moi_nhat, không SUM trực tiếp bảng này.'`,
  `COMMENT ON VIEW ${fq('fact_ton_kho_moi_nhat')} IS 'Tồn POS batch mới nhất — nguồn chuẩn PBI & Dash (schema global).'`,
  `COMMENT ON VIEW ${fq('fact_doanh_thu_moi_nhat')} IS 'DT theo đơn — nguồn chuẩn PBI & Dash.'`,
  `INSERT INTO ${fq('dim_kho')} (kho, kho_id, ma_quoc_gia)
   VALUES ('KHO NHẬT BẢN KHÔNG VAT', NULL, '84')
   ON CONFLICT (kho) DO NOTHING`,
  `CREATE OR REPLACE VIEW ${fq('pbi_catalog')} AS
   SELECT * FROM (VALUES
     ('dim_date', 'dimension', 'Lịch — nối fact qua ngay'),
     ('dim_kho', 'dimension', 'Kho — nối fact qua cột kho'),
     ('dim_spu', 'dimension', 'SPU — nối qua spu_key'),
     ('fact_doanh_thu_moi_nhat', 'fact', 'Doanh thu (đơn) — không dùng fact_doanh_thu thô'),
     ('fact_ton_kho_moi_nhat', 'fact', 'Tồn kho — không dùng fact_ton_kho thô'),
     ('fact_don_hang_moi_nhat', 'fact', 'Đơn header'),
     ('fact_don_hang_ct_moi_nhat', 'fact', 'Đơn dòng'),
     ('fact_po_moi_nhat', 'fact', 'PO / hàng về'),
     ('vw_day_ton_xau', 'analytics', 'Tồn xấu theo ngày'),
     ('snapshot_ton_xau', 'snapshot', 'Chốt tồn xấu')
   ) AS t(object_name, layer, ghi_chu)`,
];

(async () => {
  const c = new Client({
    connectionString: ENV.SUPABASE_DB_URL,
    ssl: { rejectUnauthorized: false },
  });
  await c.connect();
  try {
    await c.query(`SET search_path TO ${SCHEMA}, public`);
    for (const sql of SQL) {
      await c.query(sql);
      console.log('ok', sql.slice(0, 72).replace(/\s+/g, ' '));
    }
    const k = await c.query(`SELECT kho FROM ${fq('dim_kho')} ORDER BY kho`);
    console.log('dim_kho:', k.rows.map((r) => r.kho).join(', '));
  } finally {
    await c.end();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});