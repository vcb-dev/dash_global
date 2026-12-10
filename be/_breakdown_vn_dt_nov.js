const fs = require('fs');
const { Client } = require('pg');
const { runWithSchema } = require('./lib/db');
const queries = require('./lib/queries');

function loadEnv() {
  const env = { ...process.env };
  fs.readFileSync('.env', 'utf8')
    .split(/\r?\n/)
    .forEach((l) => {
      const m = l.match(/^\s*([^#=]+)=(.*)$/);
      if (m && env[m[1].trim()] === undefined) env[m[1].trim()] = m[2].trim();
    });
  return env;
}

const FROM = '2026-11-01';
const TO = '2026-11-30';

const NOT_DV = `(
  (d.spu_key IN ('DỊCH VỤ XI VÀNG VÀNG TRANG SỨC') OR upper(coalesce(d.ten_san_pham,'')) = 'XIVANGVANG')
  OR (
    coalesce(d.phan_khuc,'') <> 'Dịch vụ/Đặt hàng'
    AND coalesce(d.loai_ma,'') <> 'Hộp/Phụ kiện'
    AND coalesce(d.loai_tru_doanh_thu, false) = false
    AND upper(coalesce(d.spu_key,'')) NOT IN ('C500391')
    AND coalesce(d.ten_san_pham,'') !~* 'b[oộ][[:space:]]*đo[[:space:]]*ni|bo[[:space:]]*do[[:space:]]*ni'
  )
)`;

function ty(v) {
  return `${(Number(v) / 1e9).toFixed(3)} tỷ`;
}

(async () => {
  const c = new Client({ connectionString: loadEnv().SUPABASE_DB_URL, ssl: { rejectUnauthorized: false } });
  await c.connect();

  const ov = await runWithSchema('vietnam', () => queries.overview({ from: FROM, to: TO }));
  const dash = Number(ov.kpi.dt) || 0;

  const [r] = (
    await c.query(
      `
      SELECT
        (SELECT coalesce(sum(order_revenue_vnd),0) FROM vietnam.fact_doanh_thu_moi_nhat
          WHERE ngay BETWEEN $1::date AND $2::date) AS mv_moi_nhat,
        (SELECT coalesce(sum(order_revenue_vnd),0) FROM vietnam.fact_doanh_thu_tat_ca
          WHERE ngay BETWEEN $1::date AND $2::date) AS mv_tat_ca,
        (SELECT coalesce(sum(f.order_revenue_vnd),0)
           FROM vietnam.fact_doanh_thu_moi_nhat f LEFT JOIN vietnam.dim_spu d ON d.spu_key=f.spu_key
          WHERE f.ngay BETWEEN $1::date AND $2::date AND ${NOT_DV}) AS mv_sau_loc_dim,
        (SELECT coalesce(sum(ol.line_amount),0)
           FROM vietnam.fact_order_line ol
           JOIN vietnam.fact_order o ON o.order_key=ol.order_key
           LEFT JOIN vietnam.dim_location l ON l.location_key=ol.location_key
          WHERE o.date_key BETWEEN $1::date AND $2::date AND o.cancelled_at IS NULL
            AND NOT EXISTS (SELECT 1 FROM vietnam.kho_loai_tru x WHERE x.kho=l.name)) AS line_chuan,
        (SELECT coalesce(sum(ol.line_amount),0)
           FROM vietnam.fact_order_line ol
           JOIN vietnam.fact_order o ON o.order_key=ol.order_key
          WHERE o.date_key BETWEEN $1::date AND $2::date AND o.cancelled_at IS NULL) AS line_moi_kho,
        (SELECT coalesce(sum(o.subtotal_price),0) FROM vietnam.fact_order o
          WHERE o.date_key BETWEEN $1::date AND $2::date AND o.cancelled_at IS NULL) AS subtotal_don,
        (SELECT coalesce(sum(o.total_price),0) FROM vietnam.fact_order o
          WHERE o.date_key BETWEEN $1::date AND $2::date AND o.cancelled_at IS NULL) AS total_price_don,
        (SELECT coalesce(sum(ol.line_amount),0)
           FROM vietnam.fact_order_line ol
           JOIN vietnam.fact_order o ON o.order_key=ol.order_key
          WHERE o.date_key BETWEEN $1::date AND $2::date) AS line_gom_ca_huy,
        (SELECT coalesce(sum(ol.line_amount),0)
           FROM vietnam.fact_order_line ol JOIN vietnam.fact_order o ON o.order_key=ol.order_key
          WHERE o.date_key BETWEEN $1::date AND $2::date AND o.cancelled_at IS NOT NULL) AS line_don_huy,
        (SELECT coalesce(sum(f.order_revenue_vnd),0)
           FROM vietnam.fact_doanh_thu_tat_ca f
           JOIN vietnam.kho_loai_tru x ON x.kho=f.kho
          WHERE f.ngay BETWEEN $1::date AND $2::date) AS mv_bi_loai_kho,
        (SELECT coalesce(sum(f.order_revenue_vnd),0)
           FROM vietnam.fact_doanh_thu_moi_nhat f
           LEFT JOIN vietnam.dim_spu d ON d.spu_key=f.spu_key
          WHERE f.ngay BETWEEN $1::date AND $2::date AND NOT (${NOT_DV})) AS mv_bi_loai_dim,
        (SELECT coalesce(sum(f.order_revenue_vnd),0)
           FROM vietnam.fact_doanh_thu_moi_nhat f
           JOIN vietnam.dim_spu d ON d.spu_key=f.spu_key AND d.phan_khuc='Mã trung gian'
          WHERE f.ngay BETWEEN $1::date AND $2::date) AS mv_ma_trung_gian
    `,
      [FROM, TO]
    )
  ).rows;

  const [live] = (
    await c.query(
      `
      WITH line_fix AS (
        SELECT ol.*, coalesce(ol.line_amount,0) AS net_rev, o.cancelled_at, o.date_key
        FROM vietnam.fact_order_line ol
        JOIN vietnam.fact_order o ON o.order_key=ol.order_key
        WHERE o.date_key BETWEEN $1::date AND $2::date
      )
      SELECT coalesce(sum(lf.net_rev * CASE WHEN lf.cancelled_at IS NULL THEN 1 ELSE 0 END),0) AS live_tu_line
      FROM line_fix lf
      LEFT JOIN vietnam.dim_location l ON l.location_key=lf.location_key
      WHERE NOT EXISTS (SELECT 1 FROM vietnam.kho_loai_tru x WHERE x.kho=l.name)
    `,
      [FROM, TO]
    )
  ).rows;

  const userSupabase = 9.8e9;

  console.log(`Kỳ ${FROM} → ${TO}\n`);
  console.log('─'.repeat(60));
  console.log(`Bạn nói Supabase Sapo     : ${ty(userSupabase)} (9,8 tỷ)`);
  console.log(`Dash KPI Doanh thu         : ${ty(dash)}`);
  console.log('─'.repeat(60));
  console.log('\n【A】Nguồn fact_order (live – khớp Sapo UI khi MV đã refresh)');
  console.log(`  Cộng line_amount, đơn không hủy, bỏ kho_loai_tru : ${ty(r.line_chuan)}`);
  console.log(`  Cộng line_amount, mọi kho (không hủy)          : ${ty(r.line_moi_kho)}`);
  console.log(`  Subtotal đơn (fact_order, không hủy)             : ${ty(r.subtotal_don)}`);
  console.log(`  Total price đơn (không hủy)                    : ${ty(r.total_price_don)}`);
  console.log(`  Live SQL giống định nghĩa MV                   : ${ty(live.live_tu_line)}`);
  console.log('\n【B】Matview dash đang đọc (có thể CŨ)');
  console.log(`  fact_doanh_thu_moi_nhat                          : ${ty(r.mv_moi_nhat)}`);
  console.log(`  fact_doanh_thu_tat_ca (mọi kho)                : ${ty(r.mv_tat_ca)}`);
  console.log(`  MV sau lọc dim (≈ Dash KPI)                      : ${ty(r.mv_sau_loc_dim)}`);
  console.log('\n【C】Bóc chênh Dash 12,75 ↔ line chuẩn ~11,47】');
  const stale = Number(r.mv_sau_loc_dim) - Number(live.live_tu_line);
  console.log(`  Matview CŨ − line live (kho OK)                    : ${ty(stale)}  ← refresh MV`);
  console.log(`  MV tat_ca − MV moi_nhat (kho_loai_tru)            : ${ty(Number(r.mv_tat_ca) - Number(r.mv_moi_nhat))}`);
  console.log(`  Trong MV: phần bị lọc dim (DV/hộp/bộ đo)         : ${ty(r.mv_bi_loai_dim)}`);
  console.log(`  Trong MV: mã trung gian (vẫn trong KPI)          : ${ty(r.mv_ma_trung_gian)}`);
  console.log('\n【D】Bóc chênh ~9,8 tỷ (Supabase) ↔ line chuẩn ~11,47】');
  console.log(`  line chuẩn − 9,8 tỷ                               : ${ty(Number(r.line_chuan) - userSupabase)}`);
  console.log(`  subtotal đơn − 9,8 tỷ                             : ${ty(Number(r.subtotal_don) - userSupabase)}`);
  console.log(`  line chuẩn − subtotal                             : ${ty(Number(r.line_chuan) - Number(r.subtotal_don))}`);
  console.log(`  Dòng đơn đã hủy (line_amount)                     : ${ty(r.line_don_huy)}`);
  const pkDt = (ov.spuMeta.byPk || [])
    .filter((x) => x.tinh_vao_tong && x.phan_khuc !== '(trống)')
    .reduce((a, x) => a + (Number(x.dt) || 0), 0);
  console.log('\n【E】Trên Dash (cùng kỳ)');
  console.log(`  Tổng byKho chart/table                             : ${ty((ov.byKho || []).reduce((a, x) => a + x.dt, 0))}`);
  console.log(`  Bảng phân khúc (không TG, không Trống)           : ${ty(pkDt)}`);
  console.log(`  KPI DT mã trung gian                               : ${ty(ov.kpi.dt_trung_gian)}`);

  const near98 = await c.query(
    `
    SELECT coalesce(sum(ol.line_amount),0)::float AS v
    FROM vietnam.fact_order_line ol
    JOIN vietnam.fact_order o ON o.order_key=ol.order_key
    LEFT JOIN vietnam.dim_location l ON l.location_key=ol.location_key
    LEFT JOIN vietnam.dim_spu d ON d.spu_key=ol.spu
    WHERE o.date_key BETWEEN $1::date AND $2::date AND o.cancelled_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM vietnam.kho_loai_tru x WHERE x.kho=l.name)
      AND ${NOT_DV}
    `,
    [FROM, TO]
  );
  console.log(`\n【F】Line + bỏ kho_loai_tru + lọc dim như Dash    : ${ty(near98.rows[0].v)}`);

  await c.end();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});