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

const ENV = { ...loadEnv(path.join(__dirname, '..', 'be', '.env')) };

(async () => {
  const c = new Client({
    connectionString: ENV.SUPABASE_DB_URL,
    ssl: { rejectUnauthorized: false },
  });
  await c.connect();

  // 1) Theo ngày tạo (logic hiện tại)
  const byNgay = await c.query(`
    SELECT
      count(*) FILTER (WHERE ngay BETWEEN '2026-11-01' AND '2026-11-26')::int AS cur,
      count(*) FILTER (WHERE ngay BETWEEN '2026-10-06' AND '2026-10-31')::int AS prior
    FROM global.fact_don_hang_moi_nhat
    WHERE kho IN ('KHO THÁI LAN','KHO NHẬT BẢN')
      AND trang_thai_ten = 'canceled'`);
  console.log('Hủy theo ngày TẠO đơn', byNgay.rows[0]);

  // 2) Cùng cửa sổ nhưng full tháng 10 vs 1–26/11
  const byMonth = await c.query(`
    SELECT
      count(*) FILTER (WHERE ngay BETWEEN '2026-11-01' AND '2026-11-26')::int AS cur_1_26,
      count(*) FILTER (WHERE ngay BETWEEN '2026-10-01' AND '2026-10-26')::int AS prior_same_1_26,
      count(*) FILTER (WHERE ngay BETWEEN '2026-10-01' AND '2026-10-31')::int AS oct_full,
      count(*) FILTER (WHERE ngay BETWEEN '2026-11-01' AND '2026-11-30')::int AS nov_full
    FROM global.fact_don_hang_moi_nhat
    WHERE kho IN ('KHO THÁI LAN','KHO NHẬT BẢN')
      AND trang_thai_ten = 'canceled'`);
  console.log('Hủy alternate windows', byMonth.rows[0]);

  // 3) Chi tiết từng đơn hủy 2 kỳ
  const rows = await c.query(`
    SELECT ngay::text, kho, order_id, nv_ban, tong_sau_giam::float AS tien
    FROM global.fact_don_hang_moi_nhat
    WHERE kho IN ('KHO THÁI LAN','KHO NHẬT BẢN')
      AND trang_thai_ten = 'canceled'
      AND (ngay BETWEEN '2026-11-01' AND '2026-11-26'
        OR ngay BETWEEN '2026-10-06' AND '2026-10-31')
    ORDER BY ngay, kho`);
  console.log('chi tiết hủy 2 kỳ', rows.rows.length);
  console.table(rows.rows);

  // 4) Hoàn cùng cửa sổ để đối chiếu
  const hoan = await c.query(`
    SELECT
      count(*) FILTER (WHERE ngay BETWEEN '2026-11-01' AND '2026-11-26')::int AS cur,
      count(*) FILTER (WHERE ngay BETWEEN '2026-10-06' AND '2026-10-31')::int AS prior
    FROM global.fact_don_hang_moi_nhat
    WHERE kho IN ('KHO THÁI LAN','KHO NHẬT BẢN')
      AND trang_thai_ten = 'returned'`);
  console.log('Hoàn theo ngày TẠO', hoan.rows[0]);

  const align = await c.query(`
    SELECT
      count(*) FILTER (WHERE trang_thai_ten='canceled' AND ngay BETWEEN '2026-11-01' AND '2026-11-26')::int AS huy_cur,
      count(*) FILTER (WHERE trang_thai_ten='canceled' AND ngay BETWEEN '2026-10-01' AND '2026-10-26')::int AS huy_oct126,
      count(*) FILTER (WHERE trang_thai_ten='returned' AND ngay BETWEEN '2026-11-01' AND '2026-11-26')::int AS hoan_cur,
      count(*) FILTER (WHERE trang_thai_ten='returned' AND ngay BETWEEN '2026-10-01' AND '2026-10-26')::int AS hoan_oct126
    FROM global.fact_don_hang_moi_nhat
    WHERE kho IN ('KHO THÁI LAN','KHO NHẬT BẢN')`);
  console.log('cùng ngày tháng trước (1–26)', align.rows[0], {
    pct_huy: (11 - align.rows[0].huy_oct126) / align.rows[0].huy_oct126,
    pct_hoan: (11 - align.rows[0].hoan_oct126) / align.rows[0].hoan_oct126,
  });

  await c.end();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
