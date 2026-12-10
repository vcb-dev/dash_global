const fs = require('fs');
const { Client } = require('pg');
const { runWithSchema } = require('./lib/db');
const queries = require('./lib/queries');

const FROM = process.argv[2] || '2026-11-01';
const TO = process.argv[3] || '2026-11-30';
const TOP = Number(process.argv[4]) || 40;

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

function ty(v) {
  const n = Number(v) || 0;
  return `${(n / 1e9).toFixed(3)} tỷ`;
}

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

(async () => {
  const c = new Client({ connectionString: loadEnv().SUPABASE_DB_URL, ssl: { rejectUnauthorized: false } });
  await c.connect();

  const ov = await runWithSchema('vietnam', () => queries.overview({ from: FROM, to: TO }));
  const dashKpi = Number(ov.kpi.dt) || 0;

  console.log(`\n══ Doanh thu KPI Dash (matview + lọc dim): ${ty(dashKpi)} ══`);
  console.log(`Kỳ: ${FROM} → ${TO}\n`);

  const byKho = await c.query(
    `
    SELECT f.kho, sum(f.order_revenue_vnd)::float AS dt, count(DISTINCT f.spu_key)::int AS so_spu
    FROM vietnam.fact_doanh_thu_moi_nhat f
    LEFT JOIN vietnam.dim_spu d ON d.spu_key = f.spu_key
    WHERE f.ngay BETWEEN $1::date AND $2::date AND ${NOT_DV}
    GROUP BY 1 ORDER BY dt DESC
    `,
    [FROM, TO]
  );
  console.log('【1】Theo kho (nguồn KPI):');
  console.table(
    byKho.rows.map((r) => ({
      kho: r.kho,
      dt: Math.round(r.dt),
      ty: ty(r.dt),
      spu: r.so_spu,
    }))
  );

  const byPk = await c.query(
    `
    SELECT coalesce(nullif(btrim(d.phan_khuc), ''), '(trống)') AS phan_khuc,
           sum(f.order_revenue_vnd)::float AS dt,
           count(DISTINCT f.spu_key)::int AS so_spu
    FROM vietnam.fact_doanh_thu_moi_nhat f
    LEFT JOIN vietnam.dim_spu d ON d.spu_key = f.spu_key
    WHERE f.ngay BETWEEN $1::date AND $2::date AND ${NOT_DV}
    GROUP BY 1 ORDER BY dt DESC
    `,
    [FROM, TO]
  );
  console.log('\n【2】Theo phân khúc dim (nguồn KPI):');
  console.table(
    byPk.rows.map((r) => ({
      phan_khuc: r.phan_khuc,
      dt: Math.round(r.dt),
      ty: ty(r.dt),
      spu: r.so_spu,
    }))
  );

  const topMv = await c.query(
    `
    SELECT f.spu_key,
           coalesce(d.ten_san_pham, '') AS ten,
           coalesce(d.phan_khuc, '') AS phan_khuc,
           sum(f.order_revenue_vnd)::float AS dt_mv,
           sum(f.so_luong)::float AS sl
    FROM vietnam.fact_doanh_thu_moi_nhat f
    LEFT JOIN vietnam.dim_spu d ON d.spu_key = f.spu_key
    WHERE f.ngay BETWEEN $1::date AND $2::date AND ${NOT_DV}
    GROUP BY 1, 2, 3
    ORDER BY dt_mv DESC
    LIMIT $3
    `,
    [FROM, TO, TOP]
  );
  console.log(`\n【3】Top ${TOP} SPU trên matview (đang lên KPI):`);
  topMv.rows.forEach((r, i) => {
    console.log(
      `${String(i + 1).padStart(2)}. ${r.spu_key} | ${ty(r.dt_mv)} | ${Math.round(r.dt_mv).toLocaleString('vi-VN')} | ${r.phan_khuc || '—'} | ${(r.ten || '').slice(0, 50)}`
    );
  });

  const phantom = await c.query(
    `
    WITH mv AS (
      SELECT f.spu_key, sum(f.order_revenue_vnd)::float AS dt_mv
      FROM vietnam.fact_doanh_thu_moi_nhat f
      LEFT JOIN vietnam.dim_spu d ON d.spu_key = f.spu_key
      WHERE f.ngay BETWEEN $1::date AND $2::date AND ${NOT_DV}
      GROUP BY 1
    ),
    live AS (
      SELECT ol.spu AS spu_key, sum(ol.line_amount)::float AS dt_live
      FROM vietnam.fact_order_line ol
      JOIN vietnam.fact_order o ON o.order_key = ol.order_key
      LEFT JOIN vietnam.dim_location l ON l.location_key = ol.location_key
      LEFT JOIN vietnam.dim_spu d ON d.spu_key = ol.spu
      WHERE o.date_key BETWEEN $1::date AND $2::date AND o.cancelled_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM vietnam.kho_loai_tru x WHERE x.kho = l.name)
        AND ${NOT_DV}
      GROUP BY 1
    )
    SELECT coalesce(m.spu_key, l.spu_key) AS spu_key,
           coalesce(d.ten_san_pham, '') AS ten,
           coalesce(d.phan_khuc, '') AS phan_khuc,
           coalesce(m.dt_mv, 0)::float AS dt_mv,
           coalesce(l.dt_live, 0)::float AS dt_live,
           (coalesce(m.dt_mv, 0) - coalesce(l.dt_live, 0))::float AS chenh
    FROM mv m
    FULL OUTER JOIN live l ON l.spu_key = m.spu_key
    LEFT JOIN vietnam.dim_spu d ON d.spu_key = coalesce(m.spu_key, l.spu_key)
    WHERE abs(coalesce(m.dt_mv, 0) - coalesce(l.dt_live, 0)) > 1000
    ORDER BY abs(coalesce(m.dt_mv, 0) - coalesce(l.dt_live, 0)) DESC
    LIMIT $3
    `,
    [FROM, TO, TOP]
  );
  const phantomSum = phantom.rows.reduce((s, r) => s + (Number(r.chenh) || 0), 0);
  console.log(`\n【4】Mã lệch MV (dashboard) vs line_amount live (đơn API) — tổng chênh các dòng: ${ty(phantomSum)}`);
  phantom.rows.slice(0, 25).forEach((r, i) => {
    console.log(
      `${String(i + 1).padStart(2)}. ${r.spu_key} | MV ${Math.round(r.dt_mv).toLocaleString('vi-VN')} | live ${Math.round(r.dt_live).toLocaleString('vi-VN')} | Δ ${Math.round(r.chenh).toLocaleString('vi-VN')} | ${r.phan_khuc} | ${(r.ten || '').slice(0, 40)}`
    );
  });

  const tg = await c.query(
    `
    SELECT f.spu_key, coalesce(d.ten_san_pham,'') AS ten, sum(f.order_revenue_vnd)::float AS dt
    FROM vietnam.fact_doanh_thu_moi_nhat f
    JOIN vietnam.dim_spu d ON d.spu_key = f.spu_key AND d.phan_khuc = 'Mã trung gian'
    WHERE f.ngay BETWEEN $1::date AND $2::date
    GROUP BY 1, 2 ORDER BY dt DESC LIMIT 20
    `,
    [FROM, TO]
  );
  const tgSum = tg.rows.reduce((s, r) => s + Number(r.dt), 0);
  console.log(`\n【5】Mã trung gian (góp KPI ~${ty(tgSum)} — bảng phân khúc không cộng vào tổng «hàng»):`);
  tg.rows.forEach((r, i) => {
    console.log(`${i + 1}. ${r.spu_key} | ${Math.round(r.dt).toLocaleString('vi-VN')} | ${r.ten.slice(0, 55)}`);
  });

  const noDim = await c.query(
    `
    SELECT f.spu_key, sum(f.order_revenue_vnd)::float AS dt
    FROM vietnam.fact_doanh_thu_moi_nhat f
    LEFT JOIN vietnam.dim_spu d ON d.spu_key = f.spu_key
    WHERE f.ngay BETWEEN $1::date AND $2::date AND d.spu_key IS NULL
    GROUP BY 1 ORDER BY dt DESC LIMIT 15
    `,
    [FROM, TO]
  );
  console.log('\n【6】DT trên MV nhưng không có dim_spu:');
  if (!noDim.rows.length) console.log('  (không có)');
  else
    noDim.rows.forEach((r) =>
      console.log(`  ${r.spu_key} | ${Math.round(r.dt).toLocaleString('vi-VN')}`)
    );

  const [tot] = (
    await c.query(
      `
      SELECT
        (SELECT coalesce(sum(f.order_revenue_vnd),0) FROM vietnam.fact_doanh_thu_moi_nhat f
         LEFT JOIN vietnam.dim_spu d ON d.spu_key=f.spu_key
         WHERE f.ngay BETWEEN $1 AND $2 AND ${NOT_DV}) AS mv_kpi,
        (SELECT coalesce(sum(ol.line_amount),0) FROM vietnam.fact_order_line ol
         JOIN vietnam.fact_order o ON o.order_key=ol.order_key
         LEFT JOIN vietnam.dim_location l ON l.location_key=ol.location_key
         LEFT JOIN vietnam.dim_spu d ON d.spu_key=ol.spu
         WHERE o.date_key BETWEEN $1 AND $2 AND o.cancelled_at IS NULL
           AND NOT EXISTS (SELECT 1 FROM vietnam.kho_loai_tru x WHERE x.kho=l.name)
           AND ${NOT_DV}) AS line_live
    `,
      [FROM, TO]
    )
  ).rows;

  console.log('\n【Tổng kết nguồn 12 tỷ】');
  console.log(`  Matview (Dash KPI)     : ${ty(tot.mv_kpi)}`);
  console.log(`  Line API live (chuẩn): ${ty(tot.line_live)}`);
  console.log(`  Δ matview cũ         : ${ty(Number(tot.mv_kpi) - Number(tot.line_live))}`);
  console.log(`  Trong đó mã TG       : ${ty(tgSum)}`);
  console.log(`  KPI không TG ≈       : ${ty(Number(tot.mv_kpi) - tgSum)}`);

  await c.end();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});