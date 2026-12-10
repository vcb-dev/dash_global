# Global + Việt Nam trong một Power BI (blend)

## Mở file
1. Power BI Desktop → **File → Open → Browse**
2. Chọn `Global_Vietnam_Blend.pbip` trong thư mục `powerbi/`
3. Khi hỏi **PostgreSQL**: Database = `postgres`, chế độ **Import**
4. **Credentials**: user `postgres` + mật khẩu database Supabase (Settings → Database)

Host mặc định trong model: `aws-0-ap-southeast-1.pooler.supabase.com:5432` — đổi trong **Transform data** nếu project khác.

## Mô hình — giữ nguyên 2 cụm như Global / Vietnam trên Dash

**Thống nhất:** cả Global và Vietnam — Dash/PBI chỉ dùng **`fact_*_moi_nhat`** + **`dim_spu`** (không `fact_ton_kho` thô Global; không `vietnam.fact_ton_kho` riêng). VN cache: `mv_*` (không load PBI).

### Cụm Global (đổi tên query trong PBI nếu cần)
| Supabase | PBI |
|----------|-----|
| `global.dim_date` | dim_date_g |
| `global.dim_kho` | dim_kho_g |
| `global.dim_spu` | dim_spu_g |
| `global.fact_ton_kho_moi_nhat` | fact_ton_g |
| `global.fact_doanh_thu_moi_nhat` | fact_dt_g |
| (+ đơn/PO `*_moi_nhat` nếu làm phễu) | … |

Quan hệ: `ngay` → dim_date_g, `kho` → dim_kho_g, `spu_key` → dim_spu_g.

### Cụm Việt Nam (song song, không gộp dim)
| Supabase | PBI |
|----------|-----|
| `vietnam.dim_date` | dim_date_vn (có cột **ngay** + date_key) |
| `vietnam.dim_kho` | dim_kho_vn |
| `vietnam.dim_spu` | dim_spu_vn |
| `vietnam.fact_ton_kho_moi_nhat` | fact_ton_vn |
| `vietnam.fact_doanh_thu_moi_nhat` | fact_dt_vn |
| `vietnam.fact_don_hang_moi_nhat` / `ct` / `fact_po_moi_nhat` | như Global |

**Không** nối `spu_key` Global ↔ VN (hai dim SPU riêng).

### Blend 2 thị trường — 1 filter chung (không union DB)
- **dim_thi_truong** (nhập tay): Global / Việt Nam + `thi_truong_key` trên mỗi fact.
- **dim_ngay_chung** (Power Query): `Table.Combine` cột `ngay` DISTINCT từ dim_date_g + dim_date_vn, hoặc dùng chung `global.dim_date` nếu khoảng ngày đủ cho cả hai.
- Nối mọi fact: `ngay` → dim_ngay_chung, `thi_truong_key` → dim_thi_truong.

File `Global_Vietnam_Blend.pbip` là bản **tối giản** (1 dim_date global + KPI tổng). Báo cáo đầy đủ dim SPU/kho: import bảng trên và Model **2 sao** + 2 cầu nối.

## Trang báo cáo (làm 2 phút)
1. Slicer: `dim_thi_truong[thi_truong]`
2. Slicer: `dim_date[ngay]` hoặc `dim_date[ten_thang]`
3. Card: `_KPI[Tồn SL (cuối ngày chọn)]`, `_KPI[Doanh thu]`
4. Matrix: Hàng = `dim_thi_truong[thi_truong]`, Cột = measure; hoặc line chart theo `dim_date[ngay]` + Legend `dim_thi_truong[thi_truong]`

## Refresh
Home → **Refresh** sau mỗi lần sync POS/Sapo lên Supabase.
