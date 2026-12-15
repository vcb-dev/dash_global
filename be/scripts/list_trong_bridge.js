/**
 * Mã DT rơi vào «(trống)» trên bridge Phân tích DT (phan_khuc / chung_loai).
 * Usage: node scripts/list_trong_bridge.js [from] [to]
 */
const { runWithSchema, fq, dbQuery } = require('../lib/db');

const from = process.argv[2] || '2026-11-01';
const to = process.argv[3] || '2026-11-30';
const schema = process.argv[4] || 'vietnam';

const notDv = `(
  coalesce(d.loai_ma, 'Sản phẩm') = 'Sản phẩm'
  AND coalesce(d.phan_khuc,'') <> 'Dịch vụ/Đặt hàng'
  AND coalesce(d.loai_ma,'') <> 'Hộp/Phụ kiện'
  AND coalesce(d.loai_tru_doanh_thu, false) = false
  AND upper(coalesce(d.spu_key,'')) NOT IN ('C500391')
  AND coalesce(d.ten_san_pham,'') !~* 'b[oộ][[:space:]]*đo[[:space:]]*ni|bo[[:space:]]*do[[:space:]]*ni'
)`;

const pkBlank = `coalesce(nullif(btrim(d.phan_khuc), ''), '(trống)')`;
const clBlank = `coalesce(nullif(btrim(d.chung_loai), ''), '(trống)')`;

runWithSchema(schema, async () => {
  const sum = await dbQuery(
    `
    SELECT ${pkBlank} AS pk, ${clBlank} AS cl,
           sum(f.order_revenue_vnd)::float AS dt,
           sum(f.don_chot)::float AS don
    FROM ${fq('fact_doanh_thu_moi_nhat')} f
    LEFT JOIN ${fq('dim_spu')} d ON d.spu_key = f.spu_key
    WHERE f.ngay BETWEEN $1::date AND $2::date
      AND (${notDv} OR upper(coalesce(d.ten_san_pham,'')) = 'XIVANGVANG')
    GROUP BY 1, 2
    HAVING ${pkBlank} = '(trống)' OR ${clBlank} = '(trống)'
    ORDER BY dt DESC`,
    [from, to]
  );
  console.log(`Schema ${schema} | ${from} → ${to}\n=== Nhóm blank (pk/cl) ===`);
  sum.rows.forEach((r) =>
    console.log(`  pk=${r.pk} | cl=${r.cl} | DT ${Math.round(r.dt)} | đơn ${r.don}`)
  );

  const rows = await dbQuery(
    `
    SELECT f.spu_key,
           coalesce(d.ten_san_pham, '(không có dim_spu)') AS ten,
           d.phan_khuc,
           d.chung_loai,
           d.chung_loai_pos,
           d.loai_ma,
           d.ma_cu_moi,
           (d.spu_key IS NULL) AS khong_dim,
           sum(f.order_revenue_vnd)::float AS dt,
           sum(f.don_chot)::float AS don,
           sum(f.so_luong)::float AS sl
    FROM ${fq('fact_doanh_thu_moi_nhat')} f
    LEFT JOIN ${fq('dim_spu')} d ON d.spu_key = f.spu_key
    WHERE f.ngay BETWEEN $1::date AND $2::date
      AND (${notDv} OR upper(coalesce(d.ten_san_pham,'')) = 'XIVANGVANG')
      AND (${pkBlank} = '(trống)' AND ${clBlank} = '(trống)')
    GROUP BY f.spu_key, d.ten_san_pham, d.phan_khuc, d.chung_loai, d.chung_loai_pos,
             d.loai_ma, d.ma_cu_moi, d.spu_key IS NULL
    ORDER BY dt DESC`,
    [from, to]
  );

  const tot = rows.rows.reduce((s, r) => s + (Number(r.dt) || 0), 0);
  console.log(`\n=== Mã cả phân khúc & chủng loại trống (${rows.rows.length} mã, DT ${Math.round(tot)}) ===`);
  rows.rows.forEach((r) => {
    console.log(
      [
        r.spu_key,
        String(r.ten).slice(0, 50),
        r.khong_dim ? 'NO_DIM' : '',
        `pk=${r.phan_khuc ?? '∅'}`,
        `cl=${r.chung_loai ?? '∅'}`,
        `pos=${r.chung_loai_pos ?? '∅'}`,
        `loai=${r.loai_ma ?? '∅'}`,
        `DT ${Math.round(r.dt)}`,
        `đơn ${r.don}`,
        `SL ${r.sl}`,
      ]
        .filter(Boolean)
        .join(' | ')
    );
  });
}).catch((e) => {
  console.error(e.message);
  process.exit(1);
});