-- Thống nhất với Global: Dash/PBI chỉ đọc *_moi_nhat (+ dim_spu).
-- Cache nội bộ: mv_* (matview). Không expose fact_ton_kho / fact_doanh_thu (tránh nhầm bảng thô Global).

DROP VIEW IF EXISTS vietnam.dim_spu_pbi CASCADE;
DROP VIEW IF EXISTS vietnam.fact_ton_kho_pbi CASCADE;
DROP VIEW IF EXISTS vietnam.fact_doanh_thu_pbi CASCADE;
DROP VIEW IF EXISTS vietnam.fact_don_hang_pbi CASCADE;
DROP VIEW IF EXISTS vietnam.fact_don_hang_ct_pbi CASCADE;
DROP VIEW IF EXISTS vietnam.fact_ton_kho CASCADE;
DROP VIEW IF EXISTS vietnam.fact_doanh_thu CASCADE;
DROP VIEW IF EXISTS vietnam.fact_don_hang CASCADE;
DROP VIEW IF EXISTS vietnam.fact_don_hang_ct CASCADE;

DROP MATERIALIZED VIEW IF EXISTS vietnam.fact_doanh_thu_moi_nhat CASCADE;

DO $$ DECLARE k "char"; BEGIN
  FOR k IN SELECT c.relkind FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='vietnam' AND c.relname='fact_ton_kho_moi_nhat'
  LOOP
    IF k = 'v' THEN EXECUTE 'DROP VIEW vietnam.fact_ton_kho_moi_nhat CASCADE';
    END IF;
  END LOOP;
  FOR k IN SELECT c.relkind FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='vietnam' AND c.relname='fact_doanh_thu_moi_nhat'
  LOOP
    IF k = 'v' THEN EXECUTE 'DROP VIEW vietnam.fact_doanh_thu_moi_nhat CASCADE';
    END IF;
  END LOOP;
  FOR k IN SELECT c.relkind FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='vietnam' AND c.relname='fact_don_hang_moi_nhat'
  LOOP
    IF k = 'v' THEN EXECUTE 'DROP VIEW vietnam.fact_don_hang_moi_nhat CASCADE';
    END IF;
  END LOOP;
  FOR k IN SELECT c.relkind FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='vietnam' AND c.relname='fact_don_hang_ct_moi_nhat'
  LOOP
    IF k = 'v' THEN EXECUTE 'DROP VIEW vietnam.fact_don_hang_ct_moi_nhat CASCADE';
    END IF;
  END LOOP;
  FOR k IN SELECT c.relkind FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='vietnam' AND c.relname='dim_spu'
  LOOP
    IF k = 'v' THEN EXECUTE 'DROP VIEW vietnam.dim_spu CASCADE';
    END IF;
  END LOOP;
END $$;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
             WHERE n.nspname='vietnam' AND c.relname='fact_ton_kho_moi_nhat' AND c.relkind='m') THEN
    ALTER MATERIALIZED VIEW vietnam.fact_ton_kho_moi_nhat RENAME TO mv_fact_ton_kho;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
             WHERE n.nspname='vietnam' AND c.relname='dim_spu' AND c.relkind='m') THEN
    ALTER MATERIALIZED VIEW vietnam.dim_spu RENAME TO mv_dim_spu;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
             WHERE n.nspname='vietnam' AND c.relname='fact_doanh_thu_tat_ca' AND c.relkind='m') THEN
    ALTER MATERIALIZED VIEW vietnam.fact_doanh_thu_tat_ca RENAME TO mv_fact_doanh_thu_raw;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
             WHERE n.nspname='vietnam' AND c.relname='fact_don_hang_moi_nhat' AND c.relkind='m') THEN
    ALTER MATERIALIZED VIEW vietnam.fact_don_hang_moi_nhat RENAME TO mv_fact_don_hang;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
             WHERE n.nspname='vietnam' AND c.relname='fact_don_hang_ct_moi_nhat' AND c.relkind='m') THEN
    ALTER MATERIALIZED VIEW vietnam.fact_don_hang_ct_moi_nhat RENAME TO mv_fact_don_hang_ct;
  END IF;
END $$;

CREATE OR REPLACE VIEW vietnam.fact_ton_kho_moi_nhat AS
SELECT * FROM vietnam.mv_fact_ton_kho;

CREATE OR REPLACE VIEW vietnam.fact_doanh_thu_moi_nhat AS
SELECT f.*
FROM vietnam.mv_fact_doanh_thu_raw f
WHERE NOT EXISTS (SELECT 1 FROM vietnam.kho_loai_tru x WHERE x.kho = f.kho);

CREATE OR REPLACE VIEW vietnam.fact_don_hang_moi_nhat AS
SELECT * FROM vietnam.mv_fact_don_hang;

CREATE OR REPLACE VIEW vietnam.fact_don_hang_ct_moi_nhat AS
SELECT * FROM vietnam.mv_fact_don_hang_ct;

CREATE OR REPLACE VIEW vietnam.dim_spu AS
SELECT * FROM vietnam.mv_dim_spu;

COMMENT ON VIEW vietnam.fact_ton_kho_moi_nhat IS
  'Lớp báo cáo tồn (cùng tên Global). Dữ liệu = REFRESH mv_fact_ton_kho sau inventory/XNT.';
COMMENT ON VIEW vietnam.fact_doanh_thu_moi_nhat IS
  'Lớp báo cáo DT (cùng tên Global), đã bỏ kho_loai_tru.';

GRANT SELECT ON vietnam.fact_ton_kho_moi_nhat, vietnam.fact_doanh_thu_moi_nhat,
              vietnam.fact_don_hang_moi_nhat, vietnam.fact_don_hang_ct_moi_nhat, vietnam.dim_spu
  TO postgres, anon, authenticated, service_role;

GRANT SELECT ON vietnam.mv_fact_ton_kho, vietnam.mv_fact_doanh_thu_raw, vietnam.mv_fact_don_hang,
              vietnam.mv_fact_don_hang_ct, vietnam.mv_dim_spu
  TO postgres, anon, authenticated, service_role;