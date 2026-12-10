/**
 * Kiểm tra grain / khóa nối PBI trên Supabase (global + vietnam).
 * node scripts/verify_pbi_model_db.js
 */
const { withDb } = require('../be/lib/db');

async function one(client, label, sql) {
  const { rows } = await client.query(sql);
  console.log('\n===', label, '===');
  console.table(rows);
  return rows;
}

async function main() {
  await withDb(async (client) => {
    await one(
      client,
      'vietnam.dim_date — cột & kiểu',
      `SELECT column_name, data_type
       FROM information_schema.columns
       WHERE table_schema='vietnam' AND table_name='dim_date'
       ORDER BY ordinal_position`
    );

    await one(
      client,
      'global.dim_date — có cột ngay',
      `SELECT column_name, data_type
       FROM information_schema.columns
       WHERE table_schema='global' AND table_name='dim_date'
       ORDER BY ordinal_position`
    );

    for (const sch of ['global', 'vietnam']) {
      await one(
        client,
        `${sch}.fact_don_hang_moi_nhat — trùng order_id`,
        `SELECT count(*) AS tong_dong,
                count(DISTINCT order_id) AS order_id_khac,
                count(*) - count(DISTINCT order_id) AS dong_trung_order_id
         FROM ${sch}.fact_don_hang_moi_nhat`
      );

      await one(
        client,
        `${sch}.top 5 order_id trùng (nếu có)`,
        `SELECT order_id, count(*) AS n
         FROM ${sch}.fact_don_hang_moi_nhat
         GROUP BY order_id
         HAVING count(*) > 1
         ORDER BY n DESC
         LIMIT 5`
      );

      await one(
        client,
        `${sch}.CT order_id không có header`,
        `SELECT count(DISTINCT ct.order_id) AS ct_order_ids,
                count(DISTINCT ct.order_id) FILTER (
                  WHERE NOT EXISTS (
                    SELECT 1 FROM ${sch}.fact_don_hang_moi_nhat h
                    WHERE h.order_id = ct.order_id
                  )
                ) AS ct_orphan_order_id
         FROM ${sch}.fact_don_hang_ct_moi_nhat ct`
      );

      await one(
        client,
        `${sch}.dim_kho — fact dùng cột kho (text)`,
        `SELECT
           (SELECT count(*) FROM ${sch}.dim_kho WHERE coalesce(kho,'') = '') AS dim_kho_rong,
           (SELECT count(DISTINCT kho) FROM ${sch}.fact_ton_kho_moi_nhat) AS ton_kho_distinct,
           (SELECT count(*) FROM ${sch}.fact_ton_kho_moi_nhat t
            LEFT JOIN ${sch}.dim_kho d ON d.kho = t.kho WHERE d.kho IS NULL) AS ton_kho_kho_lac`
      );

      await one(
        client,
        `${sch}.fact_ton — spu_key lạc dim_spu (mẫu)`,
        `SELECT count(*) AS dong_lac_spu
         FROM ${sch}.fact_ton_kho_moi_nhat t
         LEFT JOIN ${sch}.dim_spu d ON d.spu_key = t.spu_key
         WHERE t.spu_key IS NOT NULL AND d.spu_key IS NULL`
      );
    }

    await one(
      client,
      'vietnam — system_id vs order_id (header)',
      `SELECT
         count(*) AS n,
         count(DISTINCT order_id) AS distinct_order_id,
         count(DISTINCT system_id) AS distinct_system_id
       FROM vietnam.fact_don_hang_moi_nhat`
    );

    await one(
      client,
      'Mẫu join CT→header (vietnam)',
      `SELECT ct.order_id, h.order_id AS hdr_order_id, h.system_id
       FROM vietnam.fact_don_hang_ct_moi_nhat ct
       JOIN vietnam.fact_don_hang_moi_nhat h ON h.order_id = ct.order_id
       LIMIT 5`
    );

    await one(
      client,
      'vietnam.dim_date — date_key vs cột ngay (integer = ngày trong tháng)',
      `SELECT date_key, ngay AS ngay_trong_thang, thang, nam
       FROM vietnam.dim_date
       WHERE date_key >= '2025-12-01' AND date_key <= '2025-12-05'
       ORDER BY date_key`
    );

    await one(
      client,
      'vietnam — fact.ngay join dim (đúng = date_key)',
      `SELECT count(*) AS fact_dong,
              count(*) FILTER (WHERE d.date_key IS NULL) AS khong_khop_date_key
       FROM vietnam.fact_ton_kho_moi_nhat t
       LEFT JOIN vietnam.dim_date d ON d.date_key = t.ngay`
    );

    await one(
      client,
      'vietnam — fact.ngay join dim.ngay (SAI — số 1-31)',
      `SELECT count(*) AS fact_dong,
              count(*) FILTER (WHERE d.ngay IS NOT NULL) AS match_sai_cot_ngay
       FROM vietnam.fact_ton_kho_moi_nhat t
       LEFT JOIN vietnam.dim_date d ON d.ngay = EXTRACT(DAY FROM t.ngay)::int
          AND d.thang = EXTRACT(MONTH FROM t.ngay)::int
          AND d.nam = EXTRACT(YEAR FROM t.ngay)::int`
    );

    await one(
      client,
      'vietnam — header trùng order_id (chi tiết kho/ngay)',
      `SELECT order_id, count(*) AS n, count(DISTINCT kho) AS kho_khac,
              min(ngay) AS ngay_min, max(ngay) AS ngay_max
       FROM vietnam.fact_don_hang_moi_nhat
       GROUP BY order_id
       HAVING count(*) > 1
       LIMIT 10`
    );
  });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});