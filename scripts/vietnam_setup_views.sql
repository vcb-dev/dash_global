-- scripts/vietnam_setup_views.sql
-- Mục đích: tạo view trong schema `vietnam` có tên y hệt bảng BI của schema `global`
-- để dash dùng chung queries.js (chỉ đổi prefix schema).
-- Nguồn data: vietnam.dim_product / dim_variant / dim_location / fact_order / fact_order_line / fact_inventory
-- Nghiệp vụ: bám sát sapo-supabase-powerbi-bao-cao-SKILL.md
-- Áp 1 lần, idempotent. Chạy qua Supabase SQL editor hoặc MCP.

-- =============== 0) FUNCTION phụ ===============
CREATE OR REPLACE FUNCTION vietnam.ten_ky_trong_thang(d date)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN EXTRACT(DAY FROM d) <= 10 THEN '1. Đầu tháng'
    WHEN EXTRACT(DAY FROM d) <= 20 THEN '2. Giữa tháng'
    ELSE '3. Cuối tháng' END;
$$;

CREATE OR REPLACE FUNCTION vietnam.spu_la_che_tac(ten text)
RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT coalesce(ten, '') ~* '\([[:space:]]*ch[ếe]\s*t[áa]c[[:space:]]*\)';
$$;

CREATE OR REPLACE FUNCTION vietnam.kho_che_tac(kho text)
RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT coalesce(kho, '') ~* 'chế[[:space:]]*tác|che[[:space:]]*tac';
$$;

/** 60n chỉ khi tên (CHẾ TÁC) và kho xưởng chế tác; thiếu kho → 30n. */
CREATE OR REPLACE FUNCTION vietnam.phan_khuc_ban_ngay(ten text, kho text DEFAULT NULL)
RETURNS int LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN vietnam.spu_la_che_tac(ten)
      AND kho IS NOT NULL AND btrim(kho) <> ''
      AND vietnam.kho_che_tac(kho)
    THEN 60 ELSE 30 END;
$$;

CREATE OR REPLACE FUNCTION vietnam.spu_chung_loai(spu text)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE upper(left(coalesce(spu,''),1))
    WHEN 'N' THEN 'Nhẫn'
    WHEN 'B' THEN 'Bông tai'
    WHEN 'K' THEN 'Kiềng'
    WHEN 'L' THEN 'Lắc tay'
    WHEN 'D' THEN 'Dây chuyền'
    WHEN 'G' THEN 'Đá quý'
    WHEN 'M' THEN 'Mặt dây'
    WHEN 'C' THEN 'Charm'
    WHEN 'V' THEN 'Vòng'
    WHEN 'O' THEN 'Chốt bông tai'
    ELSE 'Các sản phẩm khác' END;
$$;

-- =============== 1) BẢNG BI-only (giống Global) ===============
CREATE TABLE IF NOT EXISTS vietnam.spu_loai_tru_doanh_thu (
  spu_key text PRIMARY KEY,
  ly_do   text,
  tao_luc timestamptz DEFAULT now()
);

CREATE TABLE IF NOT EXISTS vietnam.dim_muc_tieu (
  ngay         date NOT NULL,
  loai         text NOT NULL,
  gia_tri      numeric,
  ghi_chu      text,
  PRIMARY KEY (ngay, loai)
);

CREATE TABLE IF NOT EXISTS vietnam.lich_su_nap (
  id          bigserial PRIMARY KEY,
  nguon       text,
  loai        text,
  so_ban_ghi  integer,
  tu_ngay     date,
  den_ngay    date,
  ket_qua     text,
  thoi_gian   timestamptz DEFAULT now()
);

CREATE TABLE IF NOT EXISTS vietnam.snapshot_ton_xau (
  ngay_snapshot date NOT NULL,
  spu_key       text NOT NULL,
  kho           text NOT NULL DEFAULT '',
  ten_san_pham  text,
  chung_loai    text,
  phan_khuc     text,
  sl_ban        numeric,
  sl_ton        numeric,
  gia_tri_ton   numeric,
  ten_ky        text,
  ton_qty       numeric,
  ton_value     numeric,
  sl_30_tai_chot  numeric,
  don_30_tai_chot numeric,
  ngay_nhap_dau   date,
  ky_trong_thang  text,
  thang           date,
  PRIMARY KEY (ngay_snapshot, spu_key, kho)
);
ALTER TABLE vietnam.snapshot_ton_xau ADD COLUMN IF NOT EXISTS ton_qty numeric;
ALTER TABLE vietnam.snapshot_ton_xau ADD COLUMN IF NOT EXISTS ton_value numeric;
ALTER TABLE vietnam.snapshot_ton_xau ADD COLUMN IF NOT EXISTS sl_30_tai_chot numeric;
ALTER TABLE vietnam.snapshot_ton_xau ADD COLUMN IF NOT EXISTS don_30_tai_chot numeric;
ALTER TABLE vietnam.snapshot_ton_xau ADD COLUMN IF NOT EXISTS ngay_nhap_dau date;
ALTER TABLE vietnam.snapshot_ton_xau ADD COLUMN IF NOT EXISTS ky_trong_thang text;
ALTER TABLE vietnam.snapshot_ton_xau ADD COLUMN IF NOT EXISTS thang date;

-- =============== 2) VIEWS tên y hệt Global ===============

-- 2.0 Kho bị loại khỏi báo cáo (thêm/bớt dòng rồi chạy lại apply_vietnam_views.js)
CREATE TABLE IF NOT EXISTS vietnam.kho_loai_tru (kho text PRIMARY KEY, ly_do text);
INSERT INTO vietnam.kho_loai_tru (kho, ly_do) VALUES
  ('Vân Phong Các VAT',           'Vân Phong Các'),
  ('Kho Đồ Da',                   'Đồ da'),
  ('(Huỷ) Kho Website cũ',        'Kho huỷ'),
  ('Huỷ - Kho Live VAT (SSC cũ)', 'Kho huỷ'),
  ('Media mượn',                  'Hàng mượn'),
  ('Kho Hàng Mượn Live',          'Hàng mượn'),
  ('Kho hàng Chờ xử lý',          'Chờ xử lý')
ON CONFLICT (kho) DO NOTHING;
GRANT SELECT ON vietnam.kho_loai_tru TO anon, authenticated, service_role;

-- 2.1 dim_kho
CREATE OR REPLACE VIEW vietnam.dim_kho AS
SELECT
  l.name                       AS kho,
  l.location_key::text         AS kho_id,
  'VN'::text                   AS ma_quoc_gia
FROM vietnam.dim_location l
WHERE coalesce(l.active, true) = true
  AND NOT EXISTS (SELECT 1 FROM vietnam.kho_loai_tru x WHERE x.kho = l.name);

-- 2.1b Phiếu kho Sapo (nạp bởi scripts/sync_sapo_stock_moves.js)
CREATE TABLE IF NOT EXISTS vietnam.fact_stock_move (
  loai text NOT NULL, doc_id bigint NOT NULL, line_id bigint NOT NULL, ma_phieu text,
  ngay date NOT NULL, location_key bigint NOT NULL, variant_key bigint, sku text,
  qty numeric NOT NULL, status text, synced_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (loai, doc_id, line_id)
);

-- Tồn hiện tại theo kho × phiên bản (mốc neo để tính lùi)
DROP MATERIALIZED VIEW IF EXISTS vietnam.fact_ton_hien_tai CASCADE;
CREATE MATERIALIZED VIEW vietnam.fact_ton_hien_tai AS
WITH latest AS (SELECT max(snapshot_date) AS d FROM vietnam.fact_inventory)
SELECT
  latest.d AS ngay, i.location_key, i.variant_key,
  coalesce(max(l.name), '') AS kho,
  max(coalesce(nullif(btrim(i.sku), ''), v.sku)) AS sku,
  max(upper(btrim(coalesce(
    nullif(btrim(i.spu), ''), nullif(btrim(v.spu), ''),
    split_part(upper(btrim(coalesce(nullif(btrim(i.sku), ''), v.sku, ''))), '-', 1))))) AS spu_key,
  coalesce(sum(i.on_hand), 0)::numeric AS on_hand,
  coalesce(max(nullif(i.cost_price, 0)), max(nullif(v.cost_price, 0)), 0)::numeric AS cost_price
FROM vietnam.fact_inventory i
JOIN latest ON i.snapshot_date = latest.d
LEFT JOIN vietnam.dim_location l ON l.location_key = i.location_key
LEFT JOIN vietnam.dim_variant  v ON v.variant_key  = i.variant_key
WHERE i.variant_key IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM vietnam.kho_loai_tru x WHERE x.kho = l.name)
GROUP BY latest.d, i.location_key, i.variant_key;
CREATE UNIQUE INDEX idx_vn_thtai_pk ON vietnam.fact_ton_hien_tai (location_key, variant_key);

-- Biến động kho theo ngày. Bán = đơn đã giao hàng và không huỷ; cột xuất mang dấu dương.
-- Không có phiếu kiểm kê/điều chỉnh (API Sapo trả 403).
DROP MATERIALIZED VIEW IF EXISTS vietnam.fact_kho_ngay CASCADE;
CREATE MATERIALIZED VIEW vietnam.fact_kho_ngay AS
WITH snap AS (SELECT max(snapshot_date) AS d FROM vietnam.fact_inventory),
mv AS (
  SELECT o.date_key AS ngay, coalesce(ol.location_key, o.location_key) AS location_key, ol.variant_key,
         'ban'::text AS loai, -coalesce(ol.quantity, 0)::numeric AS qty
  FROM vietnam.fact_order_line ol
  JOIN vietnam.fact_order o ON o.order_key = ol.order_key
  WHERE o.cancelled_at IS NULL AND o.fulfillment_status = 'fulfilled'
  UNION ALL
  SELECT ngay, location_key, variant_key, loai, qty FROM vietnam.fact_stock_move
)
SELECT
  mv.ngay, mv.location_key, mv.variant_key,
  coalesce(max(l.name), '') AS kho,
  max(v.sku) AS sku,
  max(upper(btrim(coalesce(nullif(btrim(v.spu), ''), split_part(coalesce(v.sku, ''), '-', 1))))) AS spu_key,
  coalesce(sum(qty) FILTER (WHERE loai = 'nhap_ncc'), 0)     AS nhap_ncc,
  coalesce(sum(qty) FILTER (WHERE loai = 'chuyen_nhap'), 0)  AS chuyen_nhap,
  coalesce(sum(qty) FILTER (WHERE loai = 'khach_tra'), 0)    AS khach_tra,
  coalesce(-sum(qty) FILTER (WHERE loai = 'ban'), 0)         AS ban,
  coalesce(-sum(qty) FILTER (WHERE loai = 'chuyen_xuat'), 0) AS chuyen_xuat,
  coalesce(-sum(qty) FILTER (WHERE loai = 'tra_ncc'), 0)     AS tra_ncc,
  sum(qty) AS net
FROM mv
CROSS JOIN snap
LEFT JOIN vietnam.dim_location l ON l.location_key = mv.location_key
LEFT JOIN vietnam.dim_variant  v ON v.variant_key  = mv.variant_key
WHERE mv.ngay <= snap.d AND mv.location_key IS NOT NULL AND mv.variant_key IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM vietnam.kho_loai_tru x WHERE x.kho = l.name)
GROUP BY mv.ngay, mv.location_key, mv.variant_key;
CREATE INDEX idx_vn_kho_ngay ON vietnam.fact_kho_ngay (ngay);

-- 2.2 fact_ton_kho_moi_nhat — tồn hiện tại + tồn tính lùi (cuối mỗi tháng, hàng ngày từ đầu tháng trước)
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
             WHERE n.nspname='vietnam' AND c.relname='fact_ton_kho_moi_nhat' AND c.relkind='v') THEN
    EXECUTE 'DROP VIEW vietnam.fact_ton_kho_moi_nhat CASCADE';
  END IF;
END $$;
DROP MATERIALIZED VIEW IF EXISTS vietnam.fact_ton_kho_moi_nhat CASCADE;
CREATE MATERIALIZED VIEW vietnam.fact_ton_kho_moi_nhat AS
WITH latest AS (SELECT max(snapshot_date) AS d FROM vietnam.fact_inventory),
moc AS (
  SELECT g::date AS d FROM latest,
    generate_series(date_trunc('month', latest.d) - interval '1 month', latest.d - 1, interval '1 day') g
  UNION
  SELECT (m - interval '1 day')::date FROM latest,
    generate_series(date '2025-10-01', date_trunc('month', latest.d) - interval '1 month', interval '1 month') m
),
khoa AS (
  SELECT location_key, variant_key FROM vietnam.fact_ton_hien_tai WHERE on_hand <> 0
  UNION
  SELECT location_key, variant_key FROM vietnam.fact_kho_ngay
),
x AS (
  SELECT location_key, variant_key, ngay, net, nhap_ncc + chuyen_nhap + khach_tra AS nhap, ban, false AS la_moc
  FROM vietnam.fact_kho_ngay
  UNION ALL
  SELECT k.location_key, k.variant_key, moc.d, 0, 0, 0, true FROM khoa k CROSS JOIN moc
),
w AS (
  SELECT x.*,
         sum(net)  OVER s AS net_sau,
         sum(nhap) OVER s AS nhap_sau,
         sum(ban)  OVER s AS ban_sau,
         sum(nhap) OVER (PARTITION BY location_key, variant_key) AS nhap_tong,
         sum(ban)  OVER (PARTITION BY location_key, variant_key) AS ban_tong
  FROM x
  WINDOW s AS (PARTITION BY location_key, variant_key ORDER BY ngay DESC, la_moc DESC
               ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)
),
lui AS (
  SELECT w.location_key, w.variant_key, w.ngay, w.net_sau,
         coalesce(lag(nhap_sau) OVER p, nhap_tong) - nhap_sau AS nhap_ky,
         coalesce(lag(ban_sau)  OVER p, ban_tong)  - ban_sau  AS ban_ky
  FROM w WHERE la_moc
  WINDOW p AS (PARTITION BY location_key, variant_key ORDER BY ngay)
),
ten AS (
  SELECT DISTINCT ON (location_key, variant_key) location_key, variant_key, kho, sku, spu_key
  FROM vietnam.fact_kho_ngay ORDER BY location_key, variant_key, ngay DESC
)
SELECT
  now() AS lan_tai, lui.ngay,
  coalesce(h.kho, ten.kho) AS kho, coalesce(h.sku, ten.sku) AS sku, coalesce(h.spu_key, ten.spu_key) AS spu_key,
  NULL::text AS size,
  0::numeric AS begin_qty,
  lui.nhap_ky::numeric AS import_qty,
  lui.ban_ky::numeric  AS sell_export_qty,
  (coalesce(h.on_hand, 0) - lui.net_sau)::numeric AS inventory_qty,
  ((coalesce(h.on_hand, 0) - lui.net_sau) * coalesce(nullif(h.cost_price, 0), v.cost_price, 0))::numeric AS inventory_value
FROM lui
LEFT JOIN vietnam.fact_ton_hien_tai h USING (location_key, variant_key)
LEFT JOIN ten USING (location_key, variant_key)
LEFT JOIN vietnam.dim_variant v ON v.variant_key = lui.variant_key
WHERE coalesce(h.on_hand, 0) - lui.net_sau > 0
UNION ALL
SELECT
  i.synced_at                  AS lan_tai,
  i.snapshot_date              AS ngay,
  coalesce(l.name, '')         AS kho,
  coalesce(nullif(btrim(i.sku), ''), v.sku) AS sku,
  upper(btrim(coalesce(
    nullif(btrim(i.spu), ''),
    nullif(btrim(v.spu), ''),
    split_part(upper(btrim(coalesce(nullif(btrim(i.sku), ''), v.sku, ''))), '-', 1)
  ))) AS spu_key,
  NULL::text                   AS size,
  0::numeric                   AS begin_qty,
  0::numeric                   AS import_qty,
  0::numeric                   AS sell_export_qty,
  coalesce(i.on_hand, 0)::numeric       AS inventory_qty,
  coalesce(
    nullif(i.inventory_value, 0),
    coalesce(i.on_hand, 0) * coalesce(nullif(i.cost_price, 0), nullif(v.cost_price, 0), 0)
  )::numeric AS inventory_value
FROM vietnam.fact_inventory i
JOIN latest ON i.snapshot_date = latest.d
LEFT JOIN vietnam.dim_location l ON l.location_key = i.location_key
LEFT JOIN vietnam.dim_variant  v ON v.variant_key  = i.variant_key
WHERE NOT EXISTS (SELECT 1 FROM vietnam.kho_loai_tru x WHERE x.kho = l.name);

-- 2.3 fact_doanh_thu_tat_ca (mọi kho) + view fact_doanh_thu_moi_nhat (đã bỏ kho_loai_tru)
DO $$ DECLARE k "char"; BEGIN
  SELECT c.relkind INTO k FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
   WHERE n.nspname='vietnam' AND c.relname='fact_doanh_thu_moi_nhat';
  IF k = 'v' THEN EXECUTE 'DROP VIEW vietnam.fact_doanh_thu_moi_nhat CASCADE';
  ELSIF k = 'm' THEN EXECUTE 'DROP MATERIALIZED VIEW vietnam.fact_doanh_thu_moi_nhat CASCADE';
  END IF;
END $$;
DROP MATERIALIZED VIEW IF EXISTS vietnam.fact_doanh_thu_tat_ca CASCADE;
CREATE MATERIALIZED VIEW vietnam.fact_doanh_thu_tat_ca AS
WITH ord_sum AS (
  SELECT ol.order_key,
         sum(coalesce(ol.total_discount, 0))::numeric AS sum_td
  FROM vietnam.fact_order_line ol
  GROUP BY ol.order_key
),
line_fix AS (
  SELECT
    ol.*,
    -- net_rev = line_amount Sapo = qty×price − discount (khớp báo cáo Sapo UI)
    coalesce(ol.line_amount, 0)::numeric AS net_rev,
    CASE
      WHEN coalesce(os.sum_td, 0) > coalesce(o.subtotal_price, 0) + coalesce(o.total_discounts, 0) + 1 AND os.sum_td > 0
        THEN coalesce(ol.quantity, 0) * (coalesce(o.subtotal_price, 0) / os.sum_td)
      ELSE coalesce(ol.quantity, 0)
    END::numeric AS qty_fix,
    o.cancelled_at,
    o.financial_status
  FROM vietnam.fact_order_line ol
  LEFT JOIN vietnam.fact_order o ON o.order_key = ol.order_key
  LEFT JOIN ord_sum os ON os.order_key = ol.order_key
)
SELECT
  lf.synced_at                                      AS lan_tai,
  lf.date_key                                       AS ngay,
  coalesce(l.name, '')                              AS kho,
  lf.sku                                            AS sku,
  lf.spu                                            AS spu_key,
  NULL::text                                        AS size,
  CASE WHEN lf.cancelled_at IS NULL THEN 1 ELSE 0 END AS don_chot,
  (lf.qty_fix * CASE WHEN lf.cancelled_at IS NULL THEN 1 ELSE 0 END)::numeric AS so_luong,
  (lf.net_rev * CASE WHEN lf.cancelled_at IS NULL THEN 1 ELSE 0 END)::numeric AS order_revenue_vnd,
  lf.net_rev::numeric                               AS revenue_truoc_hoan,
  (lf.net_rev * CASE WHEN lf.financial_status IN ('refunded','partially_refunded') THEN 1 ELSE 0 END)::numeric AS doanh_thu_hoan
FROM line_fix lf
LEFT JOIN vietnam.dim_location l ON l.location_key = lf.location_key;

CREATE MATERIALIZED VIEW vietnam.fact_doanh_thu_moi_nhat AS
SELECT f.* FROM vietnam.fact_doanh_thu_tat_ca f
WHERE NOT EXISTS (SELECT 1 FROM vietnam.kho_loai_tru x WHERE x.kho = f.kho);
CREATE INDEX IF NOT EXISTS ix_fact_doanh_thu_moi_nhat_ngay ON vietnam.fact_doanh_thu_moi_nhat (ngay);
CREATE INDEX IF NOT EXISTS ix_fact_doanh_thu_moi_nhat_spu  ON vietnam.fact_doanh_thu_moi_nhat (spu_key);
CREATE INDEX IF NOT EXISTS ix_fact_doanh_thu_moi_nhat_kho  ON vietnam.fact_doanh_thu_moi_nhat (kho);

ALTER TABLE vietnam.fact_order ADD COLUMN IF NOT EXISTS ngay_xuat date;
ALTER TABLE vietnam.fact_order ADD COLUMN IF NOT EXISTS ngay_thanh_cong date;
ALTER TABLE vietnam.fact_order ADD COLUMN IF NOT EXISTS ngay_huy date;
ALTER TABLE vietnam.fact_order ADD COLUMN IF NOT EXISTS ngay_hoan date;
ALTER TABLE vietnam.fact_order ADD COLUMN IF NOT EXISTS ngay_hoan_1p date;

-- 2.4 fact_don_hang_moi_nhat — matview (có subquery tính so_luong)
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
             WHERE n.nspname='vietnam' AND c.relname='fact_don_hang_moi_nhat' AND c.relkind='v') THEN
    EXECUTE 'DROP VIEW vietnam.fact_don_hang_moi_nhat CASCADE';
  END IF;
END $$;
DROP MATERIALIZED VIEW IF EXISTS vietnam.fact_don_hang_moi_nhat CASCADE;
CREATE MATERIALIZED VIEW vietnam.fact_don_hang_moi_nhat AS
WITH qty AS (
  SELECT order_key, coalesce(sum(quantity),0)::numeric AS so_luong
  FROM vietnam.fact_order_line
  GROUP BY order_key
)
SELECT
  o.synced_at                      AS lan_tai,
  o.date_key                       AS ngay,
  o.order_name                     AS order_id,
  o.order_key::text                AS system_id,
  coalesce(l.name,'')              AS kho,
  CASE
    WHEN o.financial_status = 'partially_refunded'                            THEN 5
    WHEN o.financial_status = 'refunded'                                      THEN 4
    WHEN o.cancelled_at IS NOT NULL                                           THEN 3
    WHEN o.fulfillment_status = 'fulfilled'
         AND o.financial_status IN ('paid','partially_paid')                  THEN 2
    ELSE 1 END                     AS trang_thai,
  CASE
    WHEN o.financial_status = 'partially_refunded'                            THEN 'part_returned'
    WHEN o.financial_status = 'refunded'                                      THEN 'returned'
    WHEN o.cancelled_at IS NOT NULL                                           THEN 'canceled'
    WHEN o.fulfillment_status = 'fulfilled'
         AND o.financial_status IN ('paid','partially_paid')                  THEN 'delivered'
    ELSE 'pending' END              AS trang_thai_ten,
  o.customer_key::text              AS customer_id,
  NULL::text                        AS customer_code,
  NULL::text                        AS bill_phone,
  NULL::text                        AS bill_name,
  o.channel_key                     AS kenh,
  NULL::text                        AS ads_source,
  o.staff_key::text                 AS nv_ban,
  o.staff_key::text                 AS nv_tao,
  coalesce(o.subtotal_price,0)::numeric      AS tong_tien,
  coalesce(o.total_discounts,0)::numeric     AS tong_giam,
  coalesce(o.total_price,0)::numeric         AS tong_sau_giam,
  coalesce(q.so_luong, 0)::numeric  AS so_luong,
  0                                 AS is_livestream,
  NULL::text                        AS ly_do_tra,
  o.ordered_at::text                AS inserted_at,
  o.ngay_xuat                                                                  AS ngay_xuat,
  o.ngay_thanh_cong                                                            AS ngay_thanh_cong,
  coalesce(o.ngay_huy, (o.cancelled_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date) AS ngay_huy,
  o.ngay_hoan                                                                  AS ngay_hoan,
  o.ngay_hoan_1p                                                               AS ngay_hoan_1p
FROM vietnam.fact_order o
LEFT JOIN vietnam.dim_location l ON l.location_key = o.location_key
LEFT JOIN qty q ON q.order_key = o.order_key
WHERE NOT EXISTS (SELECT 1 FROM vietnam.kho_loai_tru x WHERE x.kho = l.name);

-- 2.5 fact_don_hang_ct_moi_nhat — matview
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
             WHERE n.nspname='vietnam' AND c.relname='fact_don_hang_ct_moi_nhat' AND c.relkind='v') THEN
    EXECUTE 'DROP VIEW vietnam.fact_don_hang_ct_moi_nhat CASCADE';
  END IF;
END $$;
DROP MATERIALIZED VIEW IF EXISTS vietnam.fact_don_hang_ct_moi_nhat CASCADE;
CREATE MATERIALIZED VIEW vietnam.fact_don_hang_ct_moi_nhat AS
SELECT
  ol.synced_at                          AS lan_tai,
  ol.date_key                           AS ngay,
  o.order_name                          AS order_id,
  row_number() OVER (PARTITION BY ol.order_key ORDER BY ol.line_id)::int AS line_no,
  coalesce(l.name,'')                   AS kho,
  ol.sku                                AS sku,
  ol.spu                                AS spu_key,
  ol.title                              AS ten_san_pham,
  NULL::text                            AS size,
  coalesce(ol.quantity,0)::numeric      AS so_luong,
  coalesce(ol.price,0)::numeric         AS gia_niem_yet,
  coalesce(ol.price,0)::numeric         AS gia_niem_yet_goc,
  coalesce(ol.cost_price,0)::numeric    AS gia_von_tb,
  0::numeric                            AS giam_moi_sp,
  0                                     AS giam_theo_phan_tram,
  greatest(coalesce(ol.line_amount,0) - coalesce(ol.total_discount,0), 0)::numeric AS tong_giam_dong,
  CASE WHEN o.financial_status IN ('refunded','partially_refunded')
       THEN coalesce(ol.quantity,0) ELSE 0 END::numeric  AS so_luong_tra,
  CASE WHEN ol.gift_card THEN 1 ELSE 0 END AS is_bonus
FROM vietnam.fact_order_line ol
LEFT JOIN vietnam.fact_order o  ON o.order_key = ol.order_key
LEFT JOIN vietnam.dim_location l ON l.location_key = ol.location_key
WHERE NOT EXISTS (SELECT 1 FROM vietnam.kho_loai_tru x WHERE x.kho = l.name);

-- 2.6 dim_spu — matview (join 14 lần/overview, cần cache)
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
             WHERE n.nspname='vietnam' AND c.relname='dim_spu' AND c.relkind='v') THEN
    EXECUTE 'DROP VIEW vietnam.dim_spu CASCADE';
  END IF;
END $$;
DROP MATERIALIZED VIEW IF EXISTS vietnam.dim_spu CASCADE;
CREATE MATERIALIZED VIEW vietnam.dim_spu AS
WITH agg AS (
  SELECT ol.spu,
         sum(CASE WHEN ol.date_key >= (CURRENT_DATE - (vietnam.phan_khuc_ban_ngay(coalesce(p.name, ''), l.name) || ' days')::interval)
                   AND o.cancelled_at IS NULL
                   AND NOT EXISTS (SELECT 1 FROM vietnam.kho_loai_tru x WHERE x.kho = l.name)
                  THEN coalesce(ol.quantity,0) ELSE 0 END)::numeric AS sl_30,
         min(ol.date_key) FILTER (WHERE o.cancelled_at IS NULL) AS min_date
  FROM vietnam.fact_order_line ol
  LEFT JOIN vietnam.fact_order o ON o.order_key = ol.order_key
  LEFT JOIN vietnam.dim_location l ON l.location_key = ol.location_key
  LEFT JOIN vietnam.dim_product p ON p.spu = ol.spu
  WHERE ol.spu IS NOT NULL
  GROUP BY 1
)
SELECT
  p.spu                                                           AS spu_key,
  max(p.name)                                                     AS ten_san_pham,
  vietnam.spu_chung_loai(p.spu)                                   AS chung_loai,
  'Sản phẩm'::text                                                AS loai_ma,
  min(p.created_at)::date                                         AS ngay_tao_ma,
  min(a.min_date)                                                 AS ngay_ban_dau,
  -- Mã mới: tạo SP trên Sapo ≤30 ngày (có bán hay không đều Mã mới). Mã cũ nếu đã từng có tồn trước ngày tạo.
  CASE
    WHEN min(p.created_at)::date >= (CURRENT_DATE - INTERVAL '30 days')::date
      AND NOT EXISTS (
        SELECT 1 FROM vietnam.fact_ton_kho_moi_nhat t
        WHERE t.spu_key = p.spu
          AND t.ngay < min(p.created_at)::date
          AND coalesce(t.inventory_qty, 0) > 0
      )
    THEN 'Mã mới' ELSE 'Mã cũ' END                                AS ma_cu_moi,
  CASE WHEN max(p.status) = 'active' THEN 'Trong danh mục' ELSE 'Ngoài danh mục' END AS trong_danh_muc,
  NULL::text                                                      AS spu_goc,
  max(p.product_type)                                             AS chung_loai_pos,
  -- Phân khúc theo SL bán: 30n (chuẩn) hoặc 60n nếu tên có «(CHẾ TÁC)»
  CASE
    WHEN upper(p.spu) LIKE 'MATRUNGGIAN%' THEN 'Mã trung gian'
    WHEN upper(p.spu) = 'XIVANGVANG' OR upper(coalesce(max(p.name), '')) = 'XIVANGVANG' THEN 'Xi'
    WHEN upper(coalesce(max(p.product_type), '')) = 'DỊCH VỤ GIA TĂNG'
      OR upper(p.spu) IN ('HANGBAOHANH','KHACTEN','SUACHUA','DAPTEN','SPAO','C500021','C500391')
      OR bool_or(p.spu IN (SELECT spu_key FROM vietnam.spu_loai_tru_doanh_thu))
      THEN 'Dịch vụ/Đặt hàng'
    WHEN coalesce(max(a.sl_30),0) < 0  THEN 'Khác'
    WHEN coalesce(max(a.sl_30),0) = 0  THEN
      CASE WHEN min(p.created_at)::date >= (CURRENT_DATE - INTERVAL '30 days')::date
        THEN 'Hàng mới' ELSE 'Tồn xấu' END
    WHEN max(a.sl_30) BETWEEN 1 AND 9   THEN 'Bán chậm'
    WHEN max(a.sl_30) BETWEEN 10 AND 30 THEN 'Bán thường'
    ELSE 'Bán chạy' END                                           AS phan_khuc,
  coalesce(max(a.sl_30),0)                                        AS sl_30_ngay,
  CURRENT_DATE                                                    AS ngay_chot_phan_khuc,
  NULL::text                                                      AS spunew,
  (max(p.status) = 'active')                                      AS active,
  NULL::numeric                                                   AS don_30_ngay,
  NULL::numeric                                                   AS don_huy_30_ngay,
  NULL::numeric                                                   AS don_tra_30_ngay,
  coalesce(
    bool_or(p.spu IN (SELECT spu_key FROM vietnam.spu_loai_tru_doanh_thu)),
    false
  )                                                               AS loai_tru_doanh_thu
FROM vietnam.dim_product p
LEFT JOIN agg a ON a.spu = p.spu
WHERE p.spu IS NOT NULL
GROUP BY p.spu;

-- 2.7 vw_day_ton_xau — cột khớp queries.js (dayTonXau)
DROP VIEW IF EXISTS vietnam.vw_day_ton_xau_tong CASCADE;
DROP VIEW IF EXISTS vietnam.vw_day_ton_xau CASCADE;
CREATE OR REPLACE VIEW vietnam.vw_day_ton_xau AS
WITH snap AS (
  SELECT
    s.ngay_snapshot,
    s.kho,
    s.spu_key,
    s.ten_san_pham,
    s.chung_loai,
    s.phan_khuc,
    coalesce(s.ton_qty, s.sl_ton, 0)::numeric AS ton_luc_chot,
    coalesce(s.ton_value, s.gia_tri_ton, 0)::numeric AS gt_luc_chot,
    coalesce(s.ky_trong_thang, s.ten_ky, vietnam.ten_ky_trong_thang(s.ngay_snapshot)) AS ky_trong_thang,
    coalesce(s.thang, date_trunc('month', s.ngay_snapshot)::date) AS thang
  FROM vietnam.snapshot_ton_xau s
  WHERE NOT EXISTS (SELECT 1 FROM vietnam.kho_loai_tru x WHERE x.kho = s.kho)
),
ban AS (
  SELECT s.ngay_snapshot, s.spu_key, s.kho,
         coalesce(sum(f.so_luong), 0)::numeric AS sl_ban_sau_chot,
         coalesce(sum(f.order_revenue_vnd), 0)::numeric AS dt_sau_chot
  FROM snap s
  LEFT JOIN vietnam.fact_doanh_thu_moi_nhat f
    ON f.spu_key = s.spu_key AND f.kho = s.kho AND f.ngay > s.ngay_snapshot
  GROUP BY s.ngay_snapshot, s.spu_key, s.kho
),
don_sau AS (
  SELECT s.ngay_snapshot, s.spu_key, s.kho,
         count(DISTINCT ct.order_id) FILTER (
           WHERE o.trang_thai_ten NOT IN ('canceled', 'returned')
         )::numeric AS don_chot_sau_chot
  FROM snap s
  JOIN vietnam.fact_don_hang_ct_moi_nhat ct
    ON ct.spu_key = s.spu_key AND ct.kho = s.kho AND ct.ngay > s.ngay_snapshot
  JOIN vietnam.fact_don_hang_moi_nhat o ON o.order_id = ct.order_id
  GROUP BY s.ngay_snapshot, s.spu_key, s.kho
),
ton_hien AS (
  SELECT t.spu_key, t.kho,
         sum(t.inventory_qty)::numeric AS ton_hien_tai,
         sum(t.inventory_value)::numeric AS gt_ton_hien_tai
  FROM vietnam.fact_ton_kho_moi_nhat t
  WHERE t.ngay = (SELECT max(ngay) FROM vietnam.fact_ton_kho_moi_nhat)
  GROUP BY t.spu_key, t.kho
)
SELECT
  s.ngay_snapshot,
  s.thang,
  s.ky_trong_thang,
  s.kho,
  (SELECT max(ngay) FROM vietnam.fact_ton_kho_moi_nhat) AS ngay_kiem_tra,
  s.spu_key,
  s.ten_san_pham,
  s.chung_loai,
  s.phan_khuc,
  s.ton_luc_chot,
  s.gt_luc_chot,
  coalesce(ds.don_chot_sau_chot, 0)::numeric AS don_chot_sau_chot,
  coalesce(b.sl_ban_sau_chot, 0)::numeric AS sl_ban_sau_chot,
  coalesce(b.dt_sau_chot, 0)::numeric AS dt_sau_chot,
  CASE WHEN coalesce(b.sl_ban_sau_chot, 0) > 0 OR coalesce(ds.don_chot_sau_chot, 0) >= 1 THEN 'Đã đẩy' ELSE 'Chưa đẩy' END AS trang_thai_day,
  coalesce(th.ton_hien_tai, 0)::numeric AS ton_hien_tai,
  coalesce(th.gt_ton_hien_tai, 0)::numeric AS gt_ton_hien_tai,
  greatest(s.ton_luc_chot - coalesce(th.ton_hien_tai, 0), 0)::numeric AS sl_giam_ton
FROM snap s
LEFT JOIN ban b ON b.ngay_snapshot = s.ngay_snapshot AND b.spu_key = s.spu_key AND b.kho = s.kho
LEFT JOIN don_sau ds ON ds.ngay_snapshot = s.ngay_snapshot AND ds.spu_key = s.spu_key AND ds.kho = s.kho
LEFT JOIN ton_hien th ON th.spu_key = s.spu_key AND th.kho = s.kho;

-- 2.8 dim_ky_snapshot — 3 kỳ/tháng (1, 15, cuối tháng) tới ngày DT mới nhất, giống lịch global.
CREATE OR REPLACE VIEW vietnam.dim_ky_snapshot AS
WITH bounds AS (
  SELECT date_trunc('month', min(ngay))::date AS tu, max(ngay)::date AS den
  FROM vietnam.fact_doanh_thu_moi_nhat
  WHERE ngay IS NOT NULL
),
months AS (
  SELECT generate_series(tu, den, interval '1 month')::date AS thang
  FROM bounds
),
cands AS (
  SELECT thang AS d FROM months
  UNION ALL
  SELECT (thang + 14) FROM months
  UNION ALL
  SELECT (thang + interval '1 month' - interval '1 day')::date FROM months
)
SELECT
  c.d                                               AS ngay_snapshot,
  date_trunc('month', c.d)::date                    AS thang,
  vietnam.ten_ky_trong_thang(c.d)                   AS ky_trong_thang,
  to_char(c.d, 'MM/YYYY') || ' - ' || vietnam.ten_ky_trong_thang(c.d) AS ky_label,
  (c.d - INTERVAL '29 day')::date                   AS tu_ngay_30,
  c.d                                               AS den_ngay_30,
  now()                                             AS created_at
FROM cands c
CROSS JOIN bounds b
WHERE c.d BETWEEN b.tu AND b.den;

-- 2.9 fact_po_moi_nhat — giữ dữ liệu fact_po đã nạp từ import_po.js --team=vietnam
CREATE TABLE IF NOT EXISTS vietnam.fact_po (
  lan_tai timestamptz NOT NULL,
  ngay date, ma_po text, loai_don text, trang_thai text,
  ngay_tao date, ngay_dat date, han_giao date,
  nha_cung_cap text, ma_ncc text, nguoi_tao text, nguoi_phu_trach text,
  team_dat_hang text, ghi_chu_po text,
  sku text, spu_key text, ten_san_pham text, ma_sp_goc text, phan_loai_bien_the text,
  so_luong_dat numeric, so_luong_da_nhan numeric, so_luong_con_thieu numeric,
  thong_so_ky_thuat text,
  PRIMARY KEY (lan_tai, ngay, ma_po, sku)
);
CREATE OR REPLACE VIEW vietnam.fact_po_moi_nhat AS
SELECT * FROM vietnam.fact_po
WHERE lan_tai = (SELECT max(lan_tai) FROM vietnam.fact_po);

-- 2.10 vw_day_ton_xau_tong — tổng hợp theo kỳ chốt từ vw_day_ton_xau
CREATE OR REPLACE VIEW vietnam.vw_day_ton_xau_tong AS
SELECT
  ngay_snapshot,
  thang,
  ky_trong_thang,
  ngay_kiem_tra,
  count(*)::int AS so_ma,
  count(*) FILTER (WHERE trang_thai_day = 'Đã đẩy')::int AS so_ma_da_day,
  count(*) FILTER (WHERE trang_thai_day = 'Chưa đẩy')::int AS so_ma_chua_day,
  sum(ton_luc_chot) AS ton_luc_chot,
  sum(gt_luc_chot) AS gt_luc_chot,
  sum(don_chot_sau_chot) AS don_chot_sau_chot,
  sum(sl_ban_sau_chot) AS sl_ban_sau_chot,
  sum(dt_sau_chot) AS dt_sau_chot,
  sum(ton_hien_tai) AS ton_hien_tai,
  sum(sl_giam_ton) AS sl_giam_ton
FROM vietnam.vw_day_ton_xau
GROUP BY ngay_snapshot, thang, ky_trong_thang, ngay_kiem_tra
ORDER BY ngay_snapshot;

-- 2.11 vw_spu_loai_tru_doanh_thu — wrap bảng spu_loai_tru_doanh_thu (trống) + chung_loai
CREATE OR REPLACE VIEW vietnam.vw_spu_loai_tru_doanh_thu AS
SELECT
  s.spu_key,
  NULL::text                        AS ten_san_pham,
  NULL::text                        AS phan_khuc,
  vietnam.spu_chung_loai(s.spu_key) AS chung_loai,
  s.ly_do,
  NULL::text                        AS ghi_chu,
  TRUE                              AS active,
  s.tao_luc                         AS updated_at
FROM vietnam.spu_loai_tru_doanh_thu s;

-- =============== 2.12) INDEXES cho matview ===============
CREATE INDEX IF NOT EXISTS idx_vn_ftk_ngay    ON vietnam.fact_ton_kho_moi_nhat (ngay);
CREATE INDEX IF NOT EXISTS idx_vn_ftk_spu     ON vietnam.fact_ton_kho_moi_nhat (spu_key);
CREATE INDEX IF NOT EXISTS idx_vn_ftk_kho     ON vietnam.fact_ton_kho_moi_nhat (kho);
CREATE INDEX IF NOT EXISTS idx_vn_fdt_ngay    ON vietnam.fact_doanh_thu_tat_ca (ngay);
CREATE INDEX IF NOT EXISTS idx_vn_fdt_spu     ON vietnam.fact_doanh_thu_tat_ca (spu_key);
CREATE INDEX IF NOT EXISTS idx_vn_fdt_kho     ON vietnam.fact_doanh_thu_tat_ca (kho);
CREATE INDEX IF NOT EXISTS idx_vn_fdh_ngay    ON vietnam.fact_don_hang_moi_nhat (ngay);
CREATE INDEX IF NOT EXISTS idx_vn_fdh_tt      ON vietnam.fact_don_hang_moi_nhat (trang_thai);
CREATE INDEX IF NOT EXISTS idx_vn_fdh_kho     ON vietnam.fact_don_hang_moi_nhat (kho);
CREATE INDEX IF NOT EXISTS idx_vn_fdhct_ngay     ON vietnam.fact_don_hang_ct_moi_nhat (ngay);
CREATE INDEX IF NOT EXISTS idx_vn_fdhct_spu      ON vietnam.fact_don_hang_ct_moi_nhat (spu_key);
CREATE INDEX IF NOT EXISTS idx_vn_fdhct_order_id ON vietnam.fact_don_hang_ct_moi_nhat (order_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_vn_dim_spu_pk ON vietnam.dim_spu (spu_key);
CREATE INDEX IF NOT EXISTS idx_vn_dim_spu_pk2   ON vietnam.dim_spu (phan_khuc);
CREATE INDEX IF NOT EXISTS idx_vn_dim_spu_loai  ON vietnam.dim_spu (loai_ma);

-- =============== 3) PERMISSION ===============
-- Để BE (service_role) đọc được. Supabase mặc định schema mới chỉ grant usage cho postgres.
GRANT USAGE ON SCHEMA vietnam TO anon, authenticated, service_role;
GRANT SELECT ON ALL TABLES IN SCHEMA vietnam TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA vietnam GRANT SELECT ON TABLES TO anon, authenticated, service_role;
