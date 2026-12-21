/**
 * Báo cáo doanh thu theo mã SKU (ĐÃ LỌC) — T1–3/2026 và T10–12/2026.
 * Định dạng như file Sapo: Tên sản phẩm | Tên thuộc tính | Mã SKU | Số lượng thực | Doanh thu thuần.
 * Nguồn: fact_doanh_thu_moi_nhat (doanh thu chốt dashboard) + lọc kho/dim/tên như báo cáo Hàng số lượng.
 * Chạy: node scripts/bao_cao_ban_hang_sku.js
 */
const fs = require('fs');
const path = require('path');
const XLSX = require('xlsx');
const { dbQuery, runWithSchema } = require('../be/lib/db');

const OUT_DIR = path.join(__dirname, '..', 'bao_cao');
const DIM = `
  d.loai_ma = 'Sản phẩm'
  AND coalesce(d.phan_khuc,'') NOT IN ('Dịch vụ/Đặt hàng','Mã trung gian')
  AND coalesce(d.chung_loai,'') <> 'Đá quý'
  AND coalesce(d.ten_san_pham,'') !~* '\\([[:space:]]*ch[ếe][[:space:]]*t[áa]c[[:space:]]*\\)'
  AND coalesce(d.ten_san_pham,'') NOT ILIKE '%hộp%' AND coalesce(d.ten_san_pham,'') NOT ILIKE '%khăn%'
  AND coalesce(d.ten_san_pham,'') NOT ILIKE '%nước rửa%' AND coalesce(d.ten_san_pham,'') NOT ILIKE '%túi%'
  AND coalesce(d.ten_san_pham,'') NOT ILIKE '%đo ni%' AND coalesce(d.ten_san_pham,'') NOT ILIKE '%giấy đảm bảo%'
  AND coalesce(d.ten_san_pham,'') NOT ILIKE '%đánh sáng%' AND coalesce(d.ten_san_pham,'') NOT ILIKE '%nút bông tai%'`;
const KHO = `f.kho NOT IN (SELECT kho FROM vietnam.kho_loai_tru) AND NOT (coalesce(f.kho,'') ~* 'chế[[:space:]]*tác|che[[:space:]]*tac')`;
const r0 = (x) => Math.round(Number(x) || 0);
// Lọc bổ sung trên TÊN HIỂN THỊ (dim_product) — bắt các mã (chế tác)/vật tư mà tên ở dim_spu sạch nên lọt.
const TEN_RAC = /\(\s*ch[ếe]\s*t[áa]c\s*\)|hộp|khăn|nước rửa|túi|đo ni|giấy đảm bảo|đánh sáng|nút bông tai|dịch vụ|mã trung gian/i;

async function theoKy(lo, hi) {
  const rows = await dbQuery(`
    SELECT f.sku, sum(f.so_luong)::float sl, sum(f.order_revenue_vnd)::float dt
    FROM vietnam.fact_doanh_thu_moi_nhat f JOIN vietnam.dim_spu d ON d.spu_key=f.spu_key
    WHERE f.ngay BETWEEN $1::date AND $2::date AND ${KHO} AND ${DIM}
    GROUP BY f.sku
    HAVING sum(f.so_luong) <> 0 OR sum(f.order_revenue_vnd) <> 0
    ORDER BY sum(f.order_revenue_vnd) DESC`, [lo, hi]);
  return rows.rows;
}

async function main() {
  if (!fs.existsSync(OUT_DIR)) fs.mkdirSync(OUT_DIR, { recursive: true });
  // Tên SP + thuộc tính theo SKU
  const meta = await dbQuery(`
    SELECT DISTINCT ON (v.sku) v.sku, coalesce(p.name, v.title) ten, coalesce(v.option1, v.title) thuoc_tinh
    FROM vietnam.dim_variant v LEFT JOIN vietnam.dim_product p ON p.product_key=v.product_key
    ORDER BY v.sku, v.synced_at DESC NULLS LAST`);
  const M = new Map();
  for (const r of meta.rows) M.set(r.sku, { ten: r.ten || '', tt: r.thuoc_tinh || '' });

  const KY = [
    { sheet: 'T1-3 2026', lo: '2026-01-01', hi: '2026-03-31' },
    { sheet: 'T10-12 2026', lo: '2026-10-01', hi: '2026-12-17' },
  ];
  const wb = XLSX.utils.book_new();
  for (const k of KY) {
    const rows = await theoKy(k.lo, k.hi);
    const aoa = [['Tên sản phẩm', 'Tên thuộc tính', 'Mã SKU', 'Số lượng thực', 'Doanh thu thuần']];
    let tSl = 0, tDt = 0;
    let bo = 0;
    for (const r of rows) {
      const m = M.get(r.sku) || { ten: '', tt: '' };
      if (TEN_RAC.test(m.ten)) { bo++; continue; } // loại rác theo tên hiển thị
      aoa.push([m.ten, m.tt, r.sku, r0(r.sl), r0(r.dt)]);
      tSl += r.sl; tDt += r.dt;
    }
    if (bo) console.log(`  (loại thêm ${bo} mã theo tên hiển thị)`);
    aoa.push([]);
    aoa.push(['TỔNG', '', '', r0(tSl), r0(tDt)]);
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), k.sheet);
    console.log(`${k.sheet}: ${rows.length} mã SKU | SL ${r0(tSl)} | DT ${(tDt / 1e9).toFixed(2)} tỷ`);
  }
  const file = path.join(OUT_DIR, 'Bao_cao_doanh_thu_theo_SKU_2026_da_loc.xlsx');
  XLSX.writeFile(wb, file);
  console.log('XONG:', file);
}

runWithSchema('vietnam', main).then(() => process.exit(0)).catch((e) => { console.error('FATAL', e.stack || e.message); process.exit(1); });
