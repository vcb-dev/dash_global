-- Power BI (PostgreSQL connector) thường KHÔNG liệt kê MATERIALIZED VIEW trong Navigator.
-- Vietnam: dim/fact "moi_nhat" là matview (icon M trên Supabase). Wrapper VIEW *_pbi để PBI thấy.
-- Chạy: Supabase SQL editor hoặc node scripts/apply_vietnam_pbi_wrappers.js

GRANT USAGE ON SCHEMA vietnam TO postgres;
GRANT SELECT ON ALL TABLES IN SCHEMA vietnam TO postgres, anon, authenticated, service_role;
GRANT SELECT ON vietnam.dim_spu TO postgres, anon, authenticated, service_role;
GRANT SELECT ON vietnam.fact_ton_kho_moi_nhat TO postgres, anon, authenticated, service_role;
GRANT SELECT ON vietnam.fact_doanh_thu_moi_nhat TO postgres, anon, authenticated, service_role;
GRANT SELECT ON vietnam.fact_don_hang_moi_nhat TO postgres, anon, authenticated, service_role;
GRANT SELECT ON vietnam.fact_don_hang_ct_moi_nhat TO postgres, anon, authenticated, service_role;

CREATE OR REPLACE VIEW vietnam.dim_spu_pbi AS
SELECT * FROM vietnam.dim_spu;

CREATE OR REPLACE VIEW vietnam.fact_ton_kho_pbi AS
SELECT * FROM vietnam.fact_ton_kho_moi_nhat;

CREATE OR REPLACE VIEW vietnam.fact_doanh_thu_pbi AS
SELECT * FROM vietnam.fact_doanh_thu_moi_nhat;

CREATE OR REPLACE VIEW vietnam.fact_don_hang_pbi AS
SELECT * FROM vietnam.fact_don_hang_moi_nhat;

CREATE OR REPLACE VIEW vietnam.fact_don_hang_ct_pbi AS
SELECT * FROM vietnam.fact_don_hang_ct_moi_nhat;

GRANT SELECT ON vietnam.dim_spu_pbi, vietnam.fact_ton_kho_pbi, vietnam.fact_doanh_thu_pbi,
              vietnam.fact_don_hang_pbi, vietnam.fact_don_hang_ct_pbi
  TO postgres, anon, authenticated, service_role;

COMMENT ON VIEW vietnam.dim_spu_pbi IS 'PBI Navigator — đọc từ matview vietnam.dim_spu';
COMMENT ON VIEW vietnam.fact_ton_kho_pbi IS 'PBI Navigator — đọc từ matview fact_ton_kho_moi_nhat';