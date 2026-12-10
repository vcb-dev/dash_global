-- Supabase SQL Editor — tồn kho theo BẢNG KHO (global.fact_ton_kho_moi_nhat)
-- Đổi ngày ở dòng CHOT trước mỗi khối (hoặc Find/Replace '2026-12-08').
-- Kỳ filter Dash: from 2026-11-01 → to 2026-12-08 ⇒ asOf thường = 2026-12-08

-- =============================================================================
-- A) Ngày chốt asOf trong kỳ (giống Dash)
-- =============================================================================
SELECT max(ngay)::date AS as_of
FROM global.fact_ton_kho_moi_nhat
WHERE ngay BETWEEN '2026-11-01'::date AND '2026-12-08'::date
  AND kho IN ('KHO THÁI LAN', 'KHO NHẬT BẢN', 'KHO NHẬT BẢN KHÔNG VAT');


-- =============================================================================
-- B) BẢNG KHO — RAW (sync POS, không lọc dim) — so XNK
-- =============================================================================
WITH chot(ngay) AS (SELECT '2026-12-08'::date)
SELECT t.kho,
       sum(t.inventory_qty)::bigint AS sl_ton_cuoi,
       round(sum(t.inventory_value))::bigint AS gt_ton_vnd,
       sum(t.begin_qty)::bigint AS begin_ngay,
       sum(t.import_qty)::bigint AS nhap_ngay,
       sum(t.sell_export_qty)::bigint AS xuat_ngay
FROM global.fact_ton_kho_moi_nhat t
CROSS JOIN chot c
WHERE t.ngay = c.ngay
  AND t.kho IN ('KHO THÁI LAN', 'KHO NHẬT BẢN', 'KHO NHẬT BẢN KHÔNG VAT')
GROUP BY t.kho
ORDER BY gt_ton_vnd DESC;


-- =============================================================================
-- C) BẢNG KHO — DASH (lọc dim KPI / màn Tồn kho)
-- =============================================================================
WITH chot(ngay) AS (SELECT '2026-12-08'::date)
SELECT t.kho,
       sum(t.inventory_qty)::bigint AS sl_ton_cuoi,
       round(sum(t.inventory_value))::bigint AS gt_ton_vnd
FROM global.fact_ton_kho_moi_nhat t
JOIN global.dim_spu d ON d.spu_key = t.spu_key
CROSS JOIN chot c
WHERE t.ngay = c.ngay
  AND t.kho IN ('KHO THÁI LAN', 'KHO NHẬT BẢN', 'KHO NHẬT BẢN KHÔNG VAT')
  AND coalesce(t.inventory_qty, 0) <> 0
  AND coalesce(d.loai_ma, 'Sản phẩm') = 'Sản phẩm'
  AND coalesce(d.phan_khuc, '') NOT IN ('Mã trung gian', 'Dịch vụ/Đặt hàng')
  AND coalesce(d.chung_loai, '') <> 'Các sản phẩm khác'
GROUP BY t.kho
ORDER BY gt_ton_vnd DESC;


-- =============================================================================
-- D) Tổng 3 kho — RAW vs DASH (2 dòng)
-- =============================================================================
WITH chot(ngay) AS (SELECT '2026-12-08'::date)
SELECT 'RAW' AS loai,
       sum(t.inventory_qty)::bigint AS sl,
       round(sum(t.inventory_value))::bigint AS gt_vnd
FROM global.fact_ton_kho_moi_nhat t
CROSS JOIN chot c
WHERE t.ngay = c.ngay
  AND t.kho IN ('KHO THÁI LAN', 'KHO NHẬT BẢN', 'KHO NHẬT BẢN KHÔNG VAT')
UNION ALL
SELECT 'DASH',
       sum(t.inventory_qty)::bigint,
       round(sum(t.inventory_value))::bigint
FROM global.fact_ton_kho_moi_nhat t
JOIN global.dim_spu d ON d.spu_key = t.spu_key
CROSS JOIN chot c
WHERE t.ngay = c.ngay
  AND t.kho IN ('KHO THÁI LAN', 'KHO NHẬT BẢN', 'KHO NHẬT BẢN KHÔNG VAT')
  AND coalesce(t.inventory_qty, 0) <> 0
  AND coalesce(d.loai_ma, 'Sản phẩm') = 'Sản phẩm'
  AND coalesce(d.phan_khuc, '') NOT IN ('Mã trung gian', 'Dịch vụ/Đặt hàng')
  AND coalesce(d.chung_loai, '') <> 'Các sản phẩm khác';


-- =============================================================================
-- E) KHO THÁI — RAW vs DASH (so POS ~1726 SL / ~771tr GT)
-- =============================================================================
WITH chot(ngay) AS (SELECT '2026-12-08'::date)
SELECT 'RAW' AS nguon, sum(t.inventory_qty)::bigint AS sl, round(sum(t.inventory_value))::bigint AS gt_vnd
FROM global.fact_ton_kho_moi_nhat t CROSS JOIN chot c
WHERE t.ngay = c.ngay AND t.kho = 'KHO THÁI LAN'
UNION ALL
SELECT 'DASH', sum(t.inventory_qty)::bigint, round(sum(t.inventory_value))::bigint
FROM global.fact_ton_kho_moi_nhat t
JOIN global.dim_spu d ON d.spu_key = t.spu_key
CROSS JOIN chot c
WHERE t.ngay = c.ngay AND t.kho = 'KHO THÁI LAN'
  AND coalesce(t.inventory_qty, 0) <> 0
  AND coalesce(d.loai_ma, 'Sản phẩm') = 'Sản phẩm'
  AND coalesce(d.phan_khuc, '') NOT IN ('Mã trung gian', 'Dịch vụ/Đặt hàng')
  AND coalesce(d.chung_loai, '') <> 'Các sản phẩm khác';


-- =============================================================================
-- F) KHO THÁI — hàng bị loại khỏi Dash (thường là Hộp/Phụ kiện)
-- =============================================================================
WITH chot(ngay) AS (SELECT '2026-12-08'::date)
SELECT coalesce(d.loai_ma, '(null)') AS loai_ma,
       coalesce(d.phan_khuc, '(null)') AS phan_khuc,
       sum(t.inventory_qty)::bigint AS sl,
       round(sum(t.inventory_value))::bigint AS gt_vnd
FROM global.fact_ton_kho_moi_nhat t
JOIN global.dim_spu d ON d.spu_key = t.spu_key
CROSS JOIN chot c
WHERE t.ngay = c.ngay AND t.kho = 'KHO THÁI LAN'
  AND coalesce(t.inventory_qty, 0) <> 0
  AND NOT (
    coalesce(d.loai_ma, 'Sản phẩm') = 'Sản phẩm'
    AND coalesce(d.phan_khuc, '') NOT IN ('Mã trung gian', 'Dịch vụ/Đặt hàng')
    AND coalesce(d.chung_loai, '') <> 'Các sản phẩm khác'
  )
GROUP BY 1, 2
ORDER BY sl DESC;


-- =============================================================================
-- G) Luồng kỳ theo KHO (tồn đầu / nhập / xuất / cuối) — dim Dash
-- =============================================================================
WITH chot(ngay) AS (SELECT '2026-12-08'::date),
     p AS (SELECT '2026-11-01'::date AS from_d)
SELECT t.kho,
       sum(t.begin_qty) FILTER (WHERE t.ngay = p.from_d)::bigint AS ton_dau_ky,
       sum(t.import_qty)::bigint AS nhap_trong_ky,
       sum(t.sell_export_qty)::bigint AS xuat_trong_ky,
       sum(t.inventory_qty) FILTER (WHERE t.ngay = c.ngay)::bigint AS ton_cuoi
FROM global.fact_ton_kho_moi_nhat t
JOIN global.dim_spu d ON d.spu_key = t.spu_key
CROSS JOIN chot c
CROSS JOIN p
WHERE t.ngay BETWEEN p.from_d AND c.ngay
  AND t.kho IN ('KHO THÁI LAN', 'KHO NHẬT BẢN', 'KHO NHẬT BẢN KHÔNG VAT')
  AND coalesce(d.loai_ma, 'Sản phẩm') = 'Sản phẩm'
  AND coalesce(d.phan_khuc, '') NOT IN ('Mã trung gian', 'Dịch vụ/Đặt hàng')
  AND coalesce(d.chung_loai, '') <> 'Các sản phẩm khác'
GROUP BY t.kho
ORDER BY t.kho;


-- =============================================================================
-- H) Cảnh báo — SUM fact_ton_kho thô (sai) vs moi_nhat (đúng)
-- =============================================================================
WITH c AS (SELECT '2026-12-08'::date AS chot)
SELECT 'fact_ton_kho (mọi batch)' AS nguon,
       sum(t.inventory_qty)::bigint AS sl,
       round(sum(t.inventory_value))::bigint AS gt_vnd
FROM global.fact_ton_kho t, c
WHERE t.ngay = c.chot
  AND t.kho IN ('KHO THÁI LAN', 'KHO NHẬT BẢN', 'KHO NHẬT BẢN KHÔNG VAT')
UNION ALL
SELECT 'fact_ton_kho_moi_nhat',
       sum(t.inventory_qty)::bigint,
       round(sum(t.inventory_value))::bigint
FROM global.fact_ton_kho_moi_nhat t, c
WHERE t.ngay = c.chot
  AND t.kho IN ('KHO THÁI LAN', 'KHO NHẬT BẢN', 'KHO NHẬT BẢN KHÔNG VAT');