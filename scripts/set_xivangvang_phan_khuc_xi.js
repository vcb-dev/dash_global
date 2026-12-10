/**
 * Gán phân khúc «Xi» cho dịch vụ xi vàng (XIVANGVANG) — tính vào DT, không xếp bán chạy/chậm.
 * Usage: node scripts/set_xivangvang_phan_khuc_xi.js
 */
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
const schema = env.DB_SCHEMA || 'global';

(async () => {
  const c = new Client({ connectionString: env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false } });
  await c.connect();
  const r = await c.query(
    `
    UPDATE ${schema}.dim_spu
    SET phan_khuc = 'Xi',
        ngay_chot_phan_khuc = CURRENT_DATE
    WHERE spu_key = 'DỊCH VỤ XI VÀNG VÀNG TRANG SỨC'
       OR upper(coalesce(ten_san_pham,'')) = 'XIVANGVANG'
    RETURNING spu_key, ten_san_pham, loai_ma, phan_khuc`
  );
  console.log('updated', r.rows);
  await c.end();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
