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

async function q(client, sql, params) {
  return (await client.query(sql, params)).rows;
}

(async () => {
  const env = loadEnv();
  const c = new Client({ connectionString: env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false } });
  await c.connect();

  const ranges = [
    ['2026-11-01', '2026-11-26'],
    ['2026-11-01', '2026-11-30'],
    ['2026-12-01', '2026-12-07'],
  ];

  const notDv = `(
    (d.spu_key IN ('DỊCH VỤ XI VÀNG VÀNG TRANG SỨC') OR upper(coalesce(d.ten_san_pham,'')) = 'XIVANGVANG')
    OR (
      coalesce(d.phan_khuc,'') <> 'Dịch vụ/Đặt hàng'
      AND coalesce(d.loai_ma,'') <> 'Hộp/Phụ kiện'
      AND coalesce(d.loai_tru_doanh_thu, false) = false
      AND upper(coalesce(d.spu_key,'')) NOT IN ('C500391')
      AND coalesce(d.ten_san_pham,'') !~* 'b[oộ][[:space:]]*đo[[:space:]]*ni|bo[[:space:]]*do[[:space:]]*ni'
    )
  )`;

  for (const [from, to] of ranges) {
    const ov = await runWithSchema('vietnam', () => queries.overview({ from, to }));
    const [r] = await q(
      c,
      `
      SELECT
        (SELECT coalesce(sum(order_revenue_vnd),0)::float FROM vietnam.fact_doanh_thu_moi_nhat
          WHERE ngay BETWEEN $1::date AND $2::date) AS dt_mv,
        (SELECT coalesce(sum(order_revenue_vnd),0)::float FROM vietnam.fact_doanh_thu_tat_ca
          WHERE ngay BETWEEN $1::date AND $2::date) AS dt_tat_ca,
        (SELECT coalesce(sum(f.order_revenue_vnd),0)::float
           FROM vietnam.fact_doanh_thu_moi_nhat f
           LEFT JOIN vietnam.dim_spu d ON d.spu_key = f.spu_key
          WHERE f.ngay BETWEEN $1::date AND $2::date AND ${notDv}) AS dt_mv_notdv,
        (SELECT coalesce(sum(line_amount),0)::float
           FROM vietnam.fact_order_line ol
           JOIN vietnam.fact_order o ON o.order_key = ol.order_key
           LEFT JOIN vietnam.dim_location l ON l.location_key = ol.location_key
          WHERE o.date_key BETWEEN $1::date AND $2::date AND o.cancelled_at IS NULL
            AND NOT EXISTS (SELECT 1 FROM vietnam.kho_loai_tru x WHERE x.kho = l.name)) AS line_amt_kho_ok,
        (SELECT coalesce(sum(line_amount),0)::float
           FROM vietnam.fact_order_line ol
           JOIN vietnam.fact_order o ON o.order_key = ol.order_key
          WHERE o.date_key BETWEEN $1::date AND $2::date AND o.cancelled_at IS NULL) AS line_amt_all_kho,
        (SELECT coalesce(sum(o.subtotal_price),0)::float FROM vietnam.fact_order o
          WHERE o.date_key BETWEEN $1::date AND $2::date AND o.cancelled_at IS NULL) AS order_subtotal
    `,
      [from, to]
    );

    const byKho = (ov.byKho || []).reduce((a, x) => a + x.dt, 0);
    const pkIn = (ov.spuMeta.byPk || [])
      .filter((x) => x.tinh_vao_tong && x.phan_khuc !== '(trống)')
      .reduce((a, x) => a + x.dt, 0);

    console.log(`\n=== ${from} .. ${to} ===`);
    console.log({
      kpi_dash: Math.round(ov.kpi.dt),
      byKho_sum: Math.round(byKho),
      pk_table_dt: Math.round(pkIn),
      dt_trung_gian: Math.round(ov.kpi.dt_trung_gian),
    });
    console.log({
      fact_mv_gross: Math.round(r.dt_mv),
      fact_mv_loai_dv: Math.round(r.dt_mv_notdv),
      line_amount_kho_ok: Math.round(r.line_amt_kho_ok),
      line_amount_all_kho: Math.round(r.line_amt_all_kho),
      order_subtotal: Math.round(r.order_subtotal),
      tat_ca_minus_mv: Math.round(r.dt_tat_ca - r.dt_mv),
    });
    console.log('dash - line_amount(kho ok):', Math.round(ov.kpi.dt - r.line_amt_kho_ok));
    console.log('dash - mv notdv:', Math.round(ov.kpi.dt - r.dt_mv_notdv));
  }

  const sch = await q(
    c,
    `SELECT schema_name FROM information_schema.schemata
     WHERE schema_name IN ('public','vietnam') ORDER BY 1`
  );
  console.log('\nschemas', sch.map((x) => x.schema_name));
  const pubTabs = await q(
    c,
    `SELECT table_name FROM information_schema.tables
     WHERE table_schema = 'public' AND (table_name ILIKE '%order%' OR table_name ILIKE '%sapo%')
     ORDER BY 1 LIMIT 25`
  );
  console.log('public tables', pubTabs.map((x) => x.table_name));

  const cols = await q(
    c,
    `SELECT column_name FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'pancake_order_revenue'
     ORDER BY ordinal_position`
  );
  console.log('\npancake_order_revenue cols:', cols.map((x) => x.column_name).join(', '));

  for (const [from, to] of [
    ['2026-11-01', '2026-11-26'],
    ['2026-12-01', '2026-12-07'],
  ]) {
    try {
      const [pr] = await q(
        c,
        `SELECT count(*)::int AS n,
                coalesce(sum(total_revenue),0)::float AS total_revenue,
                coalesce(sum(revenue),0)::float AS revenue
         FROM public.pancake_order_revenue
         WHERE order_date::date BETWEEN $1::date AND $2::date`,
        [from, to]
      );
      console.log(`pancake ${from}..${to}`, pr);
    } catch (e) {
      console.log('pancake query failed:', e.message);
      break;
    }
  }

  const [qtyFix] = await q(
    c,
    `
    WITH ord_sum AS (
      SELECT ol.order_key, sum(coalesce(ol.total_discount,0))::numeric AS sum_td
      FROM vietnam.fact_order_line ol GROUP BY ol.order_key
    )
    SELECT count(*)::int AS lines,
           coalesce(sum(ol.line_amount),0)::float AS sum_line_amt,
           coalesce(sum(
             coalesce(ol.line_amount,0) * CASE WHEN o.cancelled_at IS NULL THEN 1 ELSE 0 END
           ),0)::float AS sum_line_net,
           coalesce(sum(
             (CASE WHEN coalesce(os.sum_td,0) > coalesce(o.subtotal_price,0)+coalesce(o.total_discounts,0)+1 AND os.sum_td>0
               THEN coalesce(ol.quantity,0)*(coalesce(o.subtotal_price,0)/os.sum_td)
               ELSE coalesce(ol.quantity,0) END)
             * (coalesce(ol.line_amount,0)/NULLIF(ol.quantity,0))
             * CASE WHEN o.cancelled_at IS NULL THEN 1 ELSE 0 END
           ),0)::float AS approx_mv_logic
    FROM vietnam.fact_order_line ol
    JOIN vietnam.fact_order o ON o.order_key=ol.order_key
    LEFT JOIN ord_sum os ON os.order_key=ol.order_key
    LEFT JOIN vietnam.dim_location l ON l.location_key=ol.location_key
    WHERE o.date_key BETWEEN $1::date AND $2::date
      AND NOT EXISTS (SELECT 1 FROM vietnam.kho_loai_tru x WHERE x.kho=l.name)
    `,
    ['2026-11-01', '2026-11-26']
  );
  console.log('\nNov qty_fix probe', qtyFix);

  const [mvBreak] = await q(
    c,
    `
    SELECT
      coalesce(sum(f.order_revenue_vnd),0)::float AS mv_sum,
      coalesce(sum(f.revenue_truoc_hoan),0)::float AS mv_truoc_hoan,
      count(*)::int AS mv_rows
    FROM vietnam.fact_doanh_thu_moi_nhat f
    WHERE f.ngay BETWEEN $1::date AND $2::date
    `,
    ['2026-11-01', '2026-11-26']
  );
  console.log('Nov MV break', mvBreak);

  const ghost = await q(
    c,
    `
    SELECT f.kho, round(sum(f.order_revenue_vnd))::float AS dt
    FROM vietnam.fact_doanh_thu_moi_nhat f
    WHERE f.ngay BETWEEN $1::date AND $2::date
    GROUP BY 1 ORDER BY 2 DESC LIMIT 12
    `,
    ['2026-11-01', '2026-11-26']
  );
  console.log('Nov by kho (mv)', ghost);

  const [refund] = await q(
    c,
    `
    SELECT
      coalesce(sum(ol.line_amount),0)::float AS line_ok,
      coalesce(sum(ol.line_amount) FILTER (
        WHERE o.cancelled_at IS NULL AND coalesce(o.financial_status,'') NOT IN ('refunded','partially_refunded')
      ),0)::float AS line_no_refund,
      coalesce(sum(ol.line_amount) FILTER (WHERE o.financial_status IN ('refunded','partially_refunded')),0)::float AS line_refunded_status,
      count(*) FILTER (WHERE o.financial_status IN ('refunded','partially_refunded') AND o.cancelled_at IS NULL)::int AS orders_refund_not_cancel
    FROM vietnam.fact_order_line ol
    JOIN vietnam.fact_order o ON o.order_key=ol.order_key
    LEFT JOIN vietnam.dim_location l ON l.location_key=ol.location_key
    WHERE o.date_key BETWEEN $1::date AND $2::date
      AND NOT EXISTS (SELECT 1 FROM vietnam.kho_loai_tru x WHERE x.kho=l.name)
    `,
    ['2026-11-01', '2026-11-26']
  );
  console.log('Nov refund vs line_amount', refund);

  const [dates] = await q(
    c,
    `
    SELECT
      (SELECT coalesce(sum(ol.line_amount),0)::float
         FROM vietnam.fact_order_line ol
         JOIN vietnam.fact_order o ON o.order_key = ol.order_key
         LEFT JOIN vietnam.dim_location l ON l.location_key = ol.location_key
        WHERE o.date_key BETWEEN $1::date AND $2::date AND o.cancelled_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM vietnam.kho_loai_tru x WHERE x.kho = l.name)) AS by_order_date,
      (SELECT coalesce(sum(ol.line_amount),0)::float
         FROM vietnam.fact_order_line ol
         JOIN vietnam.fact_order o ON o.order_key = ol.order_key
         LEFT JOIN vietnam.dim_location l ON l.location_key = ol.location_key
        WHERE ol.date_key BETWEEN $1::date AND $2::date AND o.cancelled_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM vietnam.kho_loai_tru x WHERE x.kho = l.name)) AS by_line_date,
      (SELECT count(*)::int FROM (
         SELECT ol.order_line_key, count(*)::int AS n
         FROM vietnam.fact_order_line ol
         JOIN vietnam.fact_order o ON o.order_key = ol.order_key
         WHERE o.date_key BETWEEN $1::date AND $2::date
         GROUP BY 1 HAVING count(*) > 1) t) AS dup_order_lines
    `,
    ['2026-11-01', '2026-11-26']
  );
  console.log('Nov date_key basis', dates);

  const excl = await q(c, `SELECT kho FROM vietnam.kho_loai_tru ORDER BY 1`);
  console.log('\nkho_loai_tru', excl.map((x) => x.kho));

  const [live] = await q(
    c,
    `
    WITH ord_sum AS (
      SELECT ol.order_key, sum(coalesce(ol.total_discount, 0))::numeric AS sum_td
      FROM vietnam.fact_order_line ol GROUP BY ol.order_key
    ),
    line_fix AS (
      SELECT ol.*, coalesce(ol.line_amount, 0)::numeric AS net_rev,
        o.cancelled_at
      FROM vietnam.fact_order_line ol
      LEFT JOIN vietnam.fact_order o ON o.order_key = ol.order_key
      LEFT JOIN ord_sum os ON os.order_key = ol.order_key
      WHERE o.date_key BETWEEN $1::date AND $2::date
    )
    SELECT coalesce(sum(lf.net_rev * CASE WHEN lf.cancelled_at IS NULL THEN 1 ELSE 0 END),0)::float AS live_rev,
           count(*)::int AS live_rows
    FROM line_fix lf
    LEFT JOIN vietnam.dim_location l ON l.location_key = lf.location_key
    WHERE NOT EXISTS (SELECT 1 FROM vietnam.kho_loai_tru x WHERE x.kho = l.name)
    `,
    ['2026-11-01', '2026-11-26']
  );
  console.log('Nov live MV SQL', live);

  await c.end();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});