/**
 * Đối chiếu TC event (ngay_thanh_cong) vs sqlTcPred (created+delivered) + identity cầu nối.
 * Usage: node scripts/_check_pheu_tc_bridge.js [from] [to] [kho]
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
const from = process.argv[2] || '2026-11-01';
const to = process.argv[3] || '2026-11-26';
const kho = process.argv[4] || '';

(async () => {
  const c = new Client({
    connectionString: ENV.SUPABASE_DB_URL,
    ssl: { rejectUnauthorized: false },
  });
  await c.connect();
  const khoSql = kho ? ` AND o.kho = $3` : '';
  const params = kho ? [from, to, kho] : [from, to];

  const r = await c.query(
    `
    SELECT
      count(*) FILTER (WHERE o.ngay_xuat BETWEEN $1::date AND $2::date)::int AS don_xuat,
      count(*) FILTER (
        WHERE o.ngay_xuat BETWEEN $1::date AND $2::date
          AND (o.ngay_thanh_cong IS NULL OR o.ngay_thanh_cong > $2::date)
      )::int AS don_xuat_chua_tc,
      count(*) FILTER (
        WHERE o.ngay_thanh_cong BETWEEN $1::date AND $2::date
          AND o.ngay_xuat IS NOT NULL AND o.ngay_xuat < $1::date
      )::int AS don_xuat_truoc_tc_event,
      count(*) FILTER (
        WHERE o.ngay BETWEEN $1::date AND $2::date
          AND o.trang_thai_ten = 'delivered'
          AND o.ngay_xuat IS NOT NULL AND o.ngay_xuat < $1::date
      )::int AS don_xuat_truoc_tc_pred,
      count(*) FILTER (WHERE o.ngay_thanh_cong BETWEEN $1::date AND $2::date)::int AS don_tc_event,
      count(*) FILTER (
        WHERE o.ngay BETWEEN $1::date AND $2::date AND o.trang_thai_ten = 'delivered'
      )::int AS don_tc_pred,
      count(*) FILTER (
        WHERE o.ngay_xuat BETWEEN $1::date AND $2::date AND o.ngay BETWEEN $1::date AND $2::date
      )::int AS don_xuat_tu_chot,
      count(*) FILTER (
        WHERE o.ngay BETWEEN $1::date AND $2::date
          AND o.ngay_xuat IS NULL
          AND o.trang_thai_ten IN ('waitting','submitted','new')
      )::int AS don_chua_xuat,
      count(*) FILTER (WHERE o.ngay BETWEEN $1::date AND $2::date)::int AS don_tao_ky
    FROM global.fact_don_hang_moi_nhat o
    WHERE 1=1 ${khoSql}`,
    params
  );
  const x = r.rows[0];
  const expectEvent = x.don_xuat - x.don_xuat_chua_tc + x.don_xuat_truoc_tc_event;
  console.log({ from, to, kho: kho || 'All', ...x, expect_tc_event: expectEvent, match_event: expectEvent === x.don_tc_event });

  const dt = await c.query(
    `
    SELECT coalesce(sum(don_chot),0)::float AS don_chot_fact
    FROM global.fact_doanh_thu_moi_nhat f
    WHERE f.ngay BETWEEN $1::date AND $2::date ${kho ? 'AND f.kho = $3' : ''}`,
    params
  );
  console.log('don_chot fact_doanh_thu', dt.rows[0].don_chot_fact);
  await c.end();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
