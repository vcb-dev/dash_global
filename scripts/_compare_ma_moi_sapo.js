/**
 * Đối chiếu DT mã mới: dash vietnam vs các rule + public (nếu có).
 * Usage: node scripts/_compare_ma_moi_sapo.js [from] [to]
 * Env Sapo riêng: SAPO_DW_URL hoặc SAPO_DW_PASSWORD + host gqcrgenvhyiwwslqgfki
 */
const fs = require('fs');
const path = require('path');
const { Client } = require(path.join(__dirname, '..', 'be', 'node_modules', 'pg'));
const { runWithSchema } = require('../be/lib/db');
const queries = require('../be/lib/queries');

function loadEnv() {
  const e = { ...process.env };
  const p = path.join(__dirname, '..', 'be', '.env');
  if (fs.existsSync(p)) {
    fs.readFileSync(p, 'utf8').split(/\r?\n/).forEach((l) => {
      const m = l.match(/^\s*([^#=]+)=(.*)$/);
      if (m && e[m[1].trim()] === undefined) e[m[1].trim()] = m[2].trim();
    });
  }
  return e;
}

const FROM = process.argv[2] || '2026-11-08';
const TO = process.argv[3] || '2026-12-07';
const notDv = `(
  coalesce(d.phan_khuc,'') <> 'Dịch vụ/Đặt hàng'
  AND coalesce(d.loai_tru_doanh_thu, false) = false
  AND coalesce(d.loai_ma,'') <> 'Hộp/Phụ kiện'
)`;

function ty(v) {
  return `${(Number(v) / 1e9).toFixed(3)} tỷ`;
}

(async () => {
  const env = loadEnv();
  const dash = new Client({ connectionString: env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false } });
  await dash.connect();

  const ov = await runWithSchema('vietnam', () =>
    queries.overview({
      from: FROM,
      to: TO,
      kho: 'All',
      phan_khuc: 'All',
      phan_nhom: 'All',
      ma_cu_moi: 'All',
    })
  );

  const rules = await dash.query(
    `
    WITH created AS (
      SELECT p.spu AS spu_key, min(p.created_at)::date AS ngay_tao
      FROM vietnam.dim_product p GROUP BY 1
    ),
    f AS (
      SELECT f.spu_key, f.order_revenue_vnd, f.ngay
      FROM vietnam.fact_doanh_thu_moi_nhat f
      WHERE f.ngay BETWEEN $1::date AND $2::date
    )
    SELECT
      sum(f.order_revenue_vnd) FILTER (WHERE d.ma_cu_moi = 'Mã mới' AND ${notDv})::float AS rule_dim_hien_tai,
      sum(f.order_revenue_vnd) FILTER (
        WHERE c.ngay_tao >= ($2::date - INTERVAL '30 days')::date AND ${notDv}
      )::float AS rule_tao_30d_only,
      sum(f.order_revenue_vnd) FILTER (
        WHERE c.ngay_tao >= ($2::date - INTERVAL '30 days')::date
          AND NOT EXISTS (
            SELECT 1 FROM vietnam.fact_ton_kho_moi_nhat t
            WHERE t.spu_key = f.spu_key AND t.ngay < c.ngay_tao AND coalesce(t.inventory_qty,0) > 0
          )
          AND ${notDv}
      )::float AS rule_tao_30_khong_ton_truoc_tao,
      sum(f.order_revenue_vnd) FILTER (
        WHERE c.ngay_tao >= ($2::date - INTERVAL '30 days')::date
          AND NOT EXISTS (
            SELECT 1 FROM vietnam.fact_ton_kho_moi_nhat t
            WHERE t.spu_key = f.spu_key
              AND t.ngay >= (date_trunc('month', $2::date) - INTERVAL '1 month')::date
              AND t.ngay < date_trunc('month', $2::date)::date
              AND coalesce(t.inventory_qty,0) > 0
          )
          AND ${notDv}
      )::float AS rule_tao_30_khong_ton_thang_truoc,
      sum(f.order_revenue_vnd) FILTER (WHERE ${notDv})::float AS dt_loai_dv,
      sum(f.order_revenue_vnd)::float AS dt_gross
    FROM f
    JOIN vietnam.dim_spu d ON d.spu_key = f.spu_key
    LEFT JOIN created c ON c.spu_key = f.spu_key`,
    [FROM, TO]
  );

  const line = await dash.query(
    `
    WITH created AS (
      SELECT p.spu AS spu_key, min(p.created_at)::date AS ngay_tao
      FROM vietnam.dim_product p GROUP BY 1
    )
    SELECT
      coalesce(sum(ol.net_amount) FILTER (
        WHERE o.cancelled_at IS NULL
          AND c.ngay_tao >= ($2::date - INTERVAL '30 days')::date
          AND NOT EXISTS (
            SELECT 1 FROM vietnam.fact_ton_kho_moi_nhat t
            WHERE t.spu_key = ol.spu AND t.ngay < c.ngay_tao AND coalesce(t.inventory_qty,0) > 0
          )
      ),0)::float AS line_moi,
      coalesce(sum(ol.net_amount) FILTER (WHERE o.cancelled_at IS NULL),0)::float AS line_all
    FROM vietnam.fact_order_line ol
    JOIN vietnam.fact_order o ON o.order_key = ol.order_key
    LEFT JOIN created c ON c.spu_key = ol.spu
    LEFT JOIN vietnam.dim_location l ON l.location_key = ol.location_key
    WHERE o.date_key BETWEEN $1::date AND $2::date
      AND NOT EXISTS (SELECT 1 FROM vietnam.kho_loai_tru x WHERE x.kho = l.name)`,
    [FROM, TO]
  );

  console.log(`Kỳ ${FROM} .. ${TO}`);
  console.log('Overview KPI DT (loại DV):', ty(ov.kpi.dt));
  console.log('Overview byMa:', ov.byMa.map((r) => ({ ma: r.ma_cu_moi, dt: ty(r.dt) })));
  console.log('Rule probes (fact_doanh_thu):', Object.fromEntries(
    Object.entries(rules.rows[0]).map(([k, v]) => [k, ty(v)])
  ));
  const extra = await dash.query(
    `
    WITH c AS (
      SELECT p.spu AS spu_key, min(p.created_at)::date AS ngay_tao FROM vietnam.dim_product p GROUP BY 1
    )
    SELECT
      sum(f.order_revenue_vnd) FILTER (WHERE c.ngay_tao >= (CURRENT_DATE - INTERVAL '30 days')::date)::float AS t30_roll_today,
      sum(f.order_revenue_vnd) FILTER (WHERE d.phan_khuc = 'Hàng mới')::float AS dt_pk_hang_moi,
      sum(f.order_revenue_vnd) FILTER (
        WHERE c.ngay_tao >= f.ngay - INTERVAL '30 days'
          AND NOT EXISTS (
            SELECT 1 FROM vietnam.fact_ton_kho_moi_nhat t
            WHERE t.spu_key = f.spu_key AND t.ngay < c.ngay_tao AND coalesce(t.inventory_qty,0) > 0
          )
      )::float AS sapo_like_per_ngay_ban,
      sum(f.order_revenue_vnd) FILTER (
        WHERE c.ngay_tao >= f.ngay - INTERVAL '30 days'
      )::float AS per_ngay_ban_khong_ton_check,
      sum(f.order_revenue_vnd) FILTER (WHERE c.ngay_tao >= f.ngay - INTERVAL '90 days')::float AS per_ngay_90d
    FROM vietnam.fact_doanh_thu_moi_nhat f
    JOIN vietnam.dim_spu d ON d.spu_key = f.spu_key
    LEFT JOIN c ON c.spu_key = f.spu_key
    WHERE f.ngay BETWEEN $1::date AND $2::date`,
    [FROM, TO]
  );
  console.log('Extra probes:', Object.fromEntries(
    Object.entries(extra.rows[0]).map(([k, v]) => [k, ty(v)])
  ));
  console.log('Order lines net:', { moi: ty(line.rows[0].line_moi), all: ty(line.rows[0].line_all) });

  const pub = await dash.query(
    `SELECT table_name FROM information_schema.tables
     WHERE table_schema='public' AND table_name ILIKE '%doanh%'`
  );
  console.log('public doanh tables on dash DB:', pub.rows.map((r) => r.table_name));

  await dash.end();

  const pwd = env.SAPO_DW_PASSWORD || env.SUPABASE_SAPO_PASSWORD;
  if (pwd || env.SAPO_DW_URL) {
    const urls = [
      env.SAPO_DW_URL,
      pwd &&
        `postgresql://postgres.gqcrgenvhyiwwslqgfki:${encodeURIComponent(pwd)}@aws-0-ap-northeast-2.pooler.supabase.com:5432/postgres`,
    ].filter(Boolean);
    for (const url of urls) {
      const sapo = new Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
      try {
        await sapo.connect();
        const cols = await sapo.query(
          `SELECT column_name FROM information_schema.columns
           WHERE table_schema='public' AND table_name='doanh_thu' ORDER BY 1`
        );
        console.log('\n[Sapo DB] doanh_thu cols:', cols.rows.map((r) => r.column_name).join(' | '));
        const sample = await sapo.query(`SELECT * FROM public.doanh_thu LIMIT 1`);
        if (sample.rows[0]) console.log('sample keys', Object.keys(sample.rows[0]).slice(0, 25));
        await sapo.end();
        break;
      } catch (e) {
        console.log('\n[Sapo DB] skip:', e.message);
      }
    }
  } else {
    console.log('\n[Sapo DB] Thêm SAPO_DW_PASSWORD vào be/.env để đối chiếu public.doanh_thu');
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});