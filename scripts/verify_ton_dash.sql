-- Kiểm tra tồn Dash (schema global) — Supabase SQL Editor: chạy từng khối.
-- Sửa 2 dòng ngày trong mỗi khối nếu cần.

-- A) Ngày chốt asOf (giống Dash: max ngay trong kỳ)
SELECT max(ngay)::date AS as_of
FROM global.fact_ton_kho_moi_nhat
WHERE ngay BETWEEN '2026-11-01'::date AND '2026-12-08'::date
  AND kho IN ('KHO THÁI LAN', 'KHO NHẬT BẢN', 'KHO NHẬT BẢN KHÔNG VAT');

-- B) Raw POS (không lọc dim) — thay ngay = as_of từ A
SELECT kho,
  sum(inventory_qty)::int AS sl_cuoi,
  round(sum(inventory_value))::bigint AS gt_cuoi
FROM global.fact_ton_kho_moi_nhat
WHERE ngay = '2026-12-08'::date
  AND kho IN ('KHO THÁI LAN', 'KHO NHẬT BẢN', 'KHO NHẬT BẢN KHÔNG VAT')
GROUP BY kho ORDER BY kho;

-- C) KPI Dash Tổng quan / Tồn kho (Sản phẩm, bỏ TG/DV, giữ Hàng mới, SL>0, bỏ «Các sản phẩm khác»)
SELECT t.kho,
  sum(t.inventory_qty)::int AS sl_cuoi,
  round(sum(t.inventory_value))::bigint AS gt_cuoi
FROM global.fact_ton_kho_moi_nhat t
JOIN global.dim_spu d ON d.spu_key = t.spu_key
WHERE t.ngay = '2026-12-08'::date
  AND t.kho IN ('KHO THÁI LAN', 'KHO NHẬT BẢN', 'KHO NHẬT BẢN KHÔNG VAT')
  AND coalesce(t.inventory_qty, 0) <> 0
  AND coalesce(d.loai_ma, 'Sản phẩm') = 'Sản phẩm'
  AND coalesce(d.phan_khuc, '') NOT IN ('Mã trung gian', 'Dịch vụ/Đặt hàng')
  AND coalesce(d.chung_loai, '') <> 'Các sản phẩm khác'
GROUP BY t.kho ORDER BY t.kho;

-- D) Tổng 3 kho (một dòng — so card «Tổng tồn kho»)
SELECT sum(t.inventory_qty)::int AS sl_cuoi,
  round(sum(t.inventory_value))::bigint AS gt_cuoi
FROM global.fact_ton_kho_moi_nhat t
JOIN global.dim_spu d ON d.spu_key = t.spu_key
WHERE t.ngay = '2026-12-08'::date
  AND t.kho IN ('KHO THÁI LAN', 'KHO NHẬT BẢN', 'KHO NHẬT BẢN KHÔNG VAT')
  AND coalesce(t.inventory_qty, 0) <> 0
  AND coalesce(d.loai_ma, 'Sản phẩm') = 'Sản phẩm'
  AND coalesce(d.phan_khuc, '') NOT IN ('Mã trung gian', 'Dịch vụ/Đặt hàng')
  AND coalesce(d.chung_loai, '') <> 'Các sản phẩm khác';

-- E) Chỉ KHO THÁI LAN (lọc chip kho)
SELECT sum(t.inventory_qty)::int AS sl_cuoi,
  round(sum(t.inventory_value))::bigint AS gt_cuoi
FROM global.fact_ton_kho_moi_nhat t
JOIN global.dim_spu d ON d.spu_key = t.spu_key
WHERE t.ngay = '2026-12-08'::date
  AND t.kho = 'KHO THÁI LAN'
  AND coalesce(t.inventory_qty, 0) <> 0
  AND coalesce(d.loai_ma, 'Sản phẩm') = 'Sản phẩm'
  AND coalesce(d.phan_khuc, '') NOT IN ('Mã trung gian', 'Dịch vụ/Đặt hàng')
  AND coalesce(d.chung_loai, '') <> 'Các sản phẩm khác';

-- F) Chip phân nhóm «Các sản phẩm khác» (bỏ điều kiện <> khác; thêm chung_loai = …)
SELECT sum(t.inventory_qty)::int AS sl_cuoi,
  round(sum(t.inventory_value))::bigint AS gt_cuoi
FROM global.fact_ton_kho_moi_nhat t
JOIN global.dim_spu d ON d.spu_key = t.spu_key
WHERE t.ngay = '2026-12-08'::date
  AND t.kho = 'KHO THÁI LAN'
  AND coalesce(t.inventory_qty, 0) <> 0
  AND coalesce(d.loai_ma, 'Sản phẩm') = 'Sản phẩm'
  AND coalesce(d.phan_khuc, '') NOT IN ('Mã trung gian', 'Dịch vụ/Đặt hàng')
  AND d.chung_loai = 'Các sản phẩm khác';

-- G) Luồng kỳ 01/11 → 08/12 (dim Dash, theo kho)
SELECT t.kho,
  sum(t.begin_qty) FILTER (WHERE t.ngay = '2026-11-01'::date)::int AS ton_dau,
  sum(t.import_qty)::int AS nhap_ky,
  sum(t.sell_export_qty)::int AS xuat_ky,
  sum(t.inventory_qty) FILTER (WHERE t.ngay = '2026-12-08'::date)::int AS ton_cuoi_ngay_chot
FROM global.fact_ton_kho_moi_nhat t
JOIN global.dim_spu d ON d.spu_key = t.spu_key
WHERE t.ngay BETWEEN '2026-11-01'::date AND '2026-12-08'::date
  AND t.kho IN ('KHO THÁI LAN', 'KHO NHẬT BẢN', 'KHO NHẬT BẢN KHÔNG VAT')
  AND coalesce(d.loai_ma, 'Sản phẩm') = 'Sản phẩm'
  AND coalesce(d.phan_khuc, '') NOT IN ('Mã trung gian', 'Dịch vụ/Đặt hàng')
  AND coalesce(d.chung_loai, '') <> 'Các sản phẩm khác'
GROUP BY t.kho ORDER BY t.kho;

-- H) SL dim «Hàng mới» vẫn trong KPI (không bị loại)
SELECT sum(t.inventory_qty)::int AS sl_hang_moi,
  round(sum(t.inventory_value))::bigint AS gt_hang_moi
FROM global.fact_ton_kho_moi_nhat t
JOIN global.dim_spu d ON d.spu_key = t.spu_key
WHERE t.ngay = '2026-12-08'::date
  AND t.kho IN ('KHO THÁI LAN', 'KHO NHẬT BẢN', 'KHO NHẬT BẢN KHÔNG VAT')
  AND coalesce(t.inventory_qty, 0) <> 0
  AND d.phan_khuc = 'Hàng mới'
  AND coalesce(d.loai_ma, 'Sản phẩm') = 'Sản phẩm'
  AND coalesce(d.chung_loai, '') <> 'Các sản phẩm khác';

-- I) Phần bị loại (hộp / DV / TG…) — đối chiếu
SELECT coalesce(d.loai_ma, '(null)') AS loai_ma,
  coalesce(d.phan_khuc, '(null)') AS phan_khuc,
  sum(t.inventory_qty)::int AS sl,
  round(sum(t.inventory_value))::bigint AS gt
FROM global.fact_ton_kho_moi_nhat t
JOIN global.dim_spu d ON d.spu_key = t.spu_key
WHERE t.ngay = '2026-12-08'::date
  AND t.kho IN ('KHO THÁI LAN', 'KHO NHẬT BẢN', 'KHO NHẬT BẢN KHÔNG VAT')
  AND coalesce(t.inventory_qty, 0) <> 0
  AND NOT (
    coalesce(d.loai_ma, 'Sản phẩm') = 'Sản phẩm'
    AND coalesce(d.phan_khuc, '') NOT IN ('Mã trung gian', 'Dịch vụ/Đặt hàng')
    AND coalesce(d.chung_loai, '') <> 'Các sản phẩm khác'
  )
GROUP BY 1, 2 ORDER BY sl DESC;