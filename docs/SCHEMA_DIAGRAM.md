# Schema Diagram — Global_VCB

Sơ đồ ERD 2 schema trên Supabase. Dùng [Mermaid](https://mermaid.live) — mở file trong VSCode / GitHub để render.

- **Bên đọc**: BE `be/lib/queries.js` JOIN view `fact_*_moi_nhat`
- **Bên ghi**: `scripts/sync_*.js` + ETL Python
- **Switch schema**: `DB_SCHEMA` env hoặc `?project=global|vietnam` qua `AsyncLocalStorage`

---

## 1. Global (Pancake POS)

```mermaid
erDiagram
  dim_date ||--o{ fact_doanh_thu : "ngay"
  dim_date ||--o{ fact_ton_kho : "ngay"
  dim_date ||--o{ fact_don_hang : "ngay"
  dim_date ||--o{ fact_don_kho : "ngay"
  dim_date ||--o{ fact_po : "han_giao"
  dim_date ||--o{ snapshot_ton_xau : "ngay"

  dim_spu ||--o{ fact_doanh_thu : "spu_key"
  dim_spu ||--o{ fact_ton_kho : "spu_key"
  dim_spu ||--o{ fact_don_hang_ct : "spu_key"
  dim_spu ||--o{ fact_po : "spu_key"
  dim_spu ||--o{ snapshot_ton_xau : "spu_key"
  dim_spu ||--o{ spu_loai_tru_doanh_thu : "spu_key"

  dim_kho ||--o{ fact_doanh_thu : "kho"
  dim_kho ||--o{ fact_ton_kho : "kho"
  dim_kho ||--o{ fact_don_hang : "kho"
  dim_kho ||--o{ fact_don_kho : "kho"

  fact_don_hang ||--o{ fact_don_hang_ct : "order_id"

  lich_su_nap ||--o{ fact_doanh_thu : "lan_tai"
  lich_su_nap ||--o{ fact_ton_kho : "lan_tai"
  lich_su_nap ||--o{ fact_don_hang : "lan_tai"

  dim_ky_snapshot ||--o{ snapshot_ton_xau : "ky_key"
  dim_muc_tieu ||--o{ fact_doanh_thu : "muc_tieu_key"

  fact_doanh_thu {
    text spu_key
    text kho
    date ngay
    bigint lan_tai
    numeric order_revenue_vnd
    numeric don_chot
    numeric so_luong
  }
  fact_ton_kho {
    text spu_key
    text kho
    date ngay
    bigint lan_tai
    numeric inventory_qty
    numeric inventory_value
  }
  fact_don_hang {
    text order_id
    text kho
    date ngay
    date ngay_xuat
    date ngay_thanh_cong
    date ngay_huy
    date ngay_hoan
    text trang_thai_ten
  }
  fact_don_hang_ct {
    text order_id
    text spu_key
    numeric so_luong
    numeric gia_niem_yet
    numeric tong_giam_dong
  }
  fact_po {
    text ma_po
    text spu_key
    text ma_ncc
    date han_giao
    numeric so_luong_con_thieu
  }
  dim_spu {
    text spu_key PK
    text phan_khuc
    text chung_loai
    text ma_cu_moi
    text loai_ma
    text ten_san_pham
  }
  dim_kho {
    text kho PK
    text quoc_gia
  }
  dim_date {
    date date_key PK
    int nam
    int ky_trong_thang
  }
```

### View BE đọc (lớp mặt tiền)

| View | Nguồn | Mục đích |
|---|---|---|
| `fact_doanh_thu_moi_nhat` | `fact_doanh_thu` WHERE `lan_tai` = max | Chỉ batch mới nhất |
| `fact_ton_kho_moi_nhat` | `fact_ton_kho` WHERE `lan_tai` = max | " |
| `fact_don_hang_moi_nhat` | `fact_don_hang` " | " |
| `fact_don_hang_ct_moi_nhat` | `fact_don_hang_ct` " | " |
| `fact_don_kho_moi_nhat` | `fact_don_kho` " | " |
| `fact_po_moi_nhat` | `fact_po` " | " |

---

## 2. Vietnam (Sapo POS)

```mermaid
erDiagram
  dim_date ||--o{ fact_order : "date_key"
  dim_date ||--o{ fact_inventory : "date_key"
  dim_date ||--o{ fact_po : "date_key"
  dim_date ||--o{ fact_refund : "date_key"
  dim_date ||--o{ fact_stock_move : "date_key"
  dim_date ||--o{ fact_transaction : "date_key"
  dim_date ||--o{ fact_gold_price : "date_key"

  dim_product ||--o{ fact_order_line : "spu"
  dim_product ||--o{ fact_inventory : "spu"
  dim_product ||--o{ fact_po_line : "spu"
  dim_product ||--o{ fact_stock_move : "spu"
  dim_product ||--|| dim_variant : "product_key"

  dim_location ||--o{ fact_order : "location_key"
  dim_location ||--o{ fact_inventory : "location_key"
  dim_location ||--o{ fact_stock_move : "location_key"

  dim_customer ||--o{ fact_order : "customer_key"
  dim_channel ||--o{ fact_order : "channel_key"
  dim_staff ||--o{ fact_order : "staff_key"
  dim_promotion ||--o{ fact_order : "promotion_key"
  dim_supplier ||--o{ fact_purchase_order : "supplier_key"

  fact_order ||--o{ fact_order_line : "order_key"
  fact_order ||--o{ fact_refund : "order_key"
  fact_order ||--o{ fact_transaction : "order_key"

  fact_purchase_order ||--o{ fact_po_line : "po_key"

  fact_order {
    bigint order_key PK
    text order_name
    date date_key
    bigint location_key
    bigint channel_key
    bigint customer_key
    bigint staff_key
    text financial_status
    text fulfillment_status
    timestamp cancelled_at
    numeric total_price
    date ngay_xuat
    date ngay_thanh_cong
    date ngay_huy
    date ngay_hoan
    text shipping_province
  }
  fact_order_line {
    bigint order_key
    text spu
    numeric quantity
    numeric price
    numeric discount
  }
  fact_inventory {
    text spu
    bigint location_key
    date date_key
    numeric qty
    numeric value
  }
  fact_purchase_order {
    bigint po_key PK
    bigint supplier_key
    date date_key
  }
  fact_po_line {
    bigint po_key
    text spu
    numeric qty_ordered
    numeric qty_received
  }
  dim_product {
    bigint product_key PK
    text spu
    text name
    text product_type
    text chat_lieu
    text tuoi_vang
    date created_at
  }
  dim_location {
    bigint location_key PK
    text name
  }
  dim_customer {
    bigint customer_key PK
    text name
    text phone
  }
  dim_channel {
    bigint channel_key PK
    text name
  }
```

### Matview + view mặt tiền (lớp BE đọc)

```
fact_order  ──┐
fact_order_line ─┤──> REFRESH mv_fact_doanh_thu_raw ─> fact_doanh_thu_moi_nhat (VIEW)
dim_product ──┤                                        
dim_location──┘  
                 ──> REFRESH mv_fact_don_hang ──────> fact_don_hang_moi_nhat (VIEW)
                                                     fact_don_hang_ct_moi_nhat
                                                     
fact_inventory ──> REFRESH mv_fact_ton_kho ────────> fact_ton_kho_moi_nhat
dim_product ────> mv_dim_spu ──────────────────────> dim_spu (VIEW)
dim_location ───> dim_kho (VIEW)
fact_purchase_order + fact_po_line ────────────────> fact_po_moi_nhat
```

| View BE | Rebuild bằng |
|---|---|
| `fact_doanh_thu_moi_nhat` | `REFRESH MATERIALIZED VIEW vietnam.mv_fact_doanh_thu_raw` |
| `fact_don_hang_moi_nhat` | `REFRESH MATERIALIZED VIEW vietnam.mv_fact_don_hang` |
| `fact_ton_kho_moi_nhat` | `REFRESH MATERIALIZED VIEW vietnam.mv_fact_ton_kho` |
| `dim_spu` | `REFRESH MATERIALIZED VIEW vietnam.mv_dim_spu` |

### Bảng loại trừ

- `kho_loai_tru` — kho không báo cáo (showroom tạm, kho huỷ)
- `spu_loai_tru_doanh_thu` — SPU không tính DT (dịch vụ, bộ đo ni)

---

## 3. Luồng Sync

### Global

```
Pancake POS API
      │
      ▼  node scripts/sync_dt_ton.js [from] [to]
  fact_doanh_thu   fact_ton_kho   fact_don_hang   fact_don_hang_ct
      │
      ▼  lan_tai = batch id
  fact_*_moi_nhat (VIEW, 1 batch mới nhất)
      │
      ▼  BE queries.js JOIN dim_* + filter kho/phan_khuc/ngay
  FE Dashboard (React)
```

### Vietnam

```
Sapo Admin REST API
      │
      ├─▶ Việt Nam/etl/sync.py  (base ETL)
      ├─▶ scripts/sync_sapo_orders_funnel.js  (ngay_xuat / ngay_thanh_cong)
      ├─▶ scripts/sync_sapo_shipping_province.js  (shipping_province)
      │
      ▼
  fact_order   fact_order_line   fact_inventory   fact_purchase_order
  fact_po_line fact_stock_move   fact_refund      fact_transaction
      │
      ▼  REFRESH MATERIALIZED VIEW mv_fact_*
  mv_fact_doanh_thu_raw   mv_fact_don_hang   mv_fact_ton_kho   mv_dim_spu
      │
      ▼  VIEW facade (cùng tên cột như Global)
  fact_*_moi_nhat   dim_spu   dim_kho
      │
      ▼  BE queries.js (dùng chung code với Global)
  FE Dashboard
```

---

## 4. Relationship cho Power BI

Khi import vào Power BI, Model view cần có các relationship này (1 → *):

### Chung 2 schema

| Từ (dim, 1) | Tới (fact, *) | Active | DAX dùng |
|---|---|---|---|
| `dim_date[date_key]` | `fact_doanh_thu[ngay]` | ☑ | KPI DT mặc định |
| `dim_date[date_key]` | `fact_ton_kho[ngay]` | ☑ | KPI Tồn |
| `dim_date[date_key]` | `fact_don_hang[ngay]` | ☑ | DT Chốt (ngày chốt) |
| `dim_date[date_key]` | `fact_don_hang[ngay_xuat]` | ☐ | `USERELATIONSHIP` → DT Xuất |
| `dim_date[date_key]` | `fact_don_hang[ngay_thanh_cong]` | ☐ | `USERELATIONSHIP` → DT TC |
| `dim_date[date_key]` | `fact_don_hang[ngay_huy]` | ☐ | `USERELATIONSHIP` → Đơn huỷ |
| `dim_date[date_key]` | `fact_don_hang[ngay_hoan]` | ☐ | `USERELATIONSHIP` → Đơn hoàn |
| `dim_spu[spu_key]` | `fact_doanh_thu[spu_key]` | ☑ | Slicer phân khúc / nhóm |
| `dim_spu[spu_key]` | `fact_ton_kho[spu_key]` | ☑ | " |
| `dim_spu[spu_key]` | `fact_don_hang_ct[spu_key]` | ☑ | " |
| `dim_kho[kho]` | `fact_doanh_thu[kho]` | ☑ | Slicer kho |
| `dim_kho[kho]` | `fact_ton_kho[kho]` | ☑ | " |
| `dim_kho[kho]` | `fact_don_hang[kho]` | ☑ | " |
| `fact_don_hang[order_id]` | `fact_don_hang_ct[order_id]` | ☑ | Chi tiết đơn |

### Chỉ Vietnam (bổ sung)

| Từ | Tới | Active |
|---|---|---|
| `dim_customer[customer_key]` | `fact_order[customer_key]` | ☑ |
| `dim_channel[channel_key]` | `fact_order[channel_key]` | ☑ |
| `dim_staff[staff_key]` | `fact_order[staff_key]` | ☑ |
| `dim_location[location_key]` | `fact_order[location_key]` | ☑ |
