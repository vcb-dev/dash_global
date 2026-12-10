const fs = require('fs');
const { Client } = require('../be/node_modules/pg');
const env = {};
fs.readFileSync('d:/Cursor/Global_VCB/be/.env', 'utf8').split(/\r?\n/).forEach((l) => {
  const m = l.match(/^\s*([^#=]+)=(.*)$/);
  if (m) env[m[1].trim()] = m[2].trim();
});
(async () => {
  const c = new Client({ connectionString: env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false } });
  await c.connect();
  const ref = await c.query('SELECT count(*)::int n FROM vietnam.fact_refund');
  const o = await c.query(`
    SELECT count(*) FILTER (WHERE financial_status IN ('refunded','partially_refunded'))::int hoan,
           count(*) FILTER (WHERE cancelled_at IS NOT NULL)::int huy
    FROM vietnam.fact_order`);
  const decNgay = await c.query(`
    SELECT count(*)::int FROM vietnam.fact_don_hang_moi_nhat o
    WHERE o.trang_thai_ten = 'returned' AND o.ngay BETWEEN '2026-12-01' AND '2026-12-08'`);
  const decAll = await c.query(`
    SELECT count(*)::int FROM vietnam.fact_don_hang_moi_nhat o
    WHERE o.trang_thai_ten = 'returned'`);
  console.log({ fact_refund: ref.rows[0].n, fact_order: o.rows[0], hoan_dec_by_ngay_tao: decNgay.rows[0], hoan_total: decAll.rows[0] });
  await c.end();
})();