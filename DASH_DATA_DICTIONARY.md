# Dash — Từ điển dữ liệu

**Schema:** `DB_SCHEMA` trong `be/.env` (`global` | `vietnam`) · **Logic KPI / lọc:** `be/lib/queries.js`

| Mục | § |
|-----|---|
| [So sánh Global / VN](#so-sánh-global--việt-nam) | Tồn, DT, đơn, hủy-hoàn |
| [Tồn kho chi tiết](#tồn-kho-sl--giá-trị) | asOf, lọc, phân khúc |
| [Bộ lọc FE](#bộ-lọc-giao-diện) | Chip trên Dash |
| [View `*_moi_nhat`](#view-_moi_nhat) | Lớp BE đọc |
| [Trường dữ liệu](#trường-dữ-liệu) | Bảng & cột |
| [Vận hành](#vận-hành) | Lệnh sync |

---

## So sánh Global / Việt Nam

| | **Global** (Pancake POS) | **Việt Nam** (Sapo) |
|---|--------------------------|---------------------|
| **Tồn — bảng Dash** | `fact_ton_kho_moi_nhat` (view) | `fact_ton_kho_moi_nhat` (matview) |
| **Tồn — nguồn** | API `inventory_analytics/inventory`, `type=actual` | `fact_inventory` + lùi ngày `fact_kho_ngay` |
| **Tồn — SL / GT** | `inventory_qty` / `inventory_value` | Cùng tên cột |
| **Kho báo cáo** | Chỉ 3 kho POS (xem [tồn](#tồn-kho-sl--giá-trị)) | Mọi `dim_location` **trừ** `kho_loai_tru` |
| **DT KPI** | `fact_doanh_thu_moi_nhat` từ **đơn POS** | `fact_doanh_thu_moi_nhat` từ **dòng đơn Sapo** |
| **Đơn** | `fact_don_hang_moi_nhat` (batch POS) | Cùng tên cột, nguồn `fact_order` |
| **Hủy / hoàn kỳ** | `ngay_huy` / `ngay_hoan` (POS history), không theo ngày chốt | `refunded` trước `cancelled_at`; ngày từ Sapo sync |
| **dim_spu** | Bảng seed | Matview (product + SL 30n) |
| **Mã cũ / mới** | `dim_spu.ma_cu_moi` | Tuổi SP ~90 ngày + rule tồn trước ngày tạo |

---

## Tồn kho (SL & giá trị)

### Nguồn & grain

| | Global | Việt Nam |
|---|--------|----------|
| **Fact thô** | `fact_ton_kho` + `lich_su_nap` | `fact_inventory`, `fact_kho_ngay` |
| **Sync** | `node scripts/sync_dt_ton.js [from] [to]` | `Việt Nam/etl/sync.py` + `sync_sapo_stock_moves.js` |
| **View** | Batch `lan_tai` mới nhất `bang=fact_ton_kho` | `node scripts/apply_vietnam_views.js` |
| **Grain** | `ngay` · `kho` · `sku` (+ `spu_key`, `size`) | Giống |
| **Map SL** | `end_inventory` → `inventory_qty` | `on_hand` hoặc tồn lùi từ biến động |
| **Map GT** | `end_inventory_value` → `inventory_value` | Sapo `inventory_value` hoặc `on_hand × cost_price` |

**Global — tên kho trên Dash**

| POS | Dash |
|-----|------|
| KHO THÁI LAN | KHO THÁI LAN |
| KHO NHẬT BẢN CÓ VAT | KHO NHẬT BẢN |
| KHO NHẬT BẢN KHÔNG VAT | KHO NHẬT BẢN KHÔNG VAT |

→ Filter **Tất cả** vẫn chỉ cộng 3 kho (`sqlTonKhoScope`).

**VN — kho loại trừ:** bảng `vietnam.kho_loai_tru` (Vân Phong Các VAT, Đồ da, kho huỷ, hàng mượn, chờ xử lý…) — danh sách trong `scripts/vietnam_setup_views.sql`.

### Ngày chốt `asOf` (Overview, Tồn kho, …)

1. `asOf` = `max(ngay)` trong `fact_ton_kho_moi_nhat` thuộc `[from, to]`.
2. Không có → `max(ngay) ≤ to`.
3. KPI = **cộng đúng 1 ngày** `asOf` (không sum cả kỳ).

### Được đưa vào KPI tồn chuẩn (lọc IN trên `dim_spu` + fact)

| # | Điều kiện SQL | Ý nghĩa |
|---|---------------|---------|
| 1 | `coalesce(d.loai_ma,'Sản phẩm') = 'Sản phẩm'` | Chỉ hàng Sản phẩm |
| 2 | `coalesce(d.phan_khuc,'') NOT IN ('Mã trung gian','Dịch vụ/Đặt hàng')` | Bỏ TG & DV trên dim |
| 3 | `coalesce(d.chung_loai,'') <> 'Các sản phẩm khác'` | Bỏ nhóm “khác” |
| 4 | `coalesce(t.inventory_qty,0) <> 0` | Còn SL tồn (hầu hết màn; xem ngoại lệ KPI SL Overview) |

**Phạm vi kho:** Global — `sqlTonKhoScope` (3 kho POS). VN — view đã bỏ `kho_loai_tru`.

### Lọc thêm theo màn (dim tĩnh)

| Màn | Thêm so với bảng IN | Ghi chú |
|-----|---------------------|---------|
| **Tồn kho** (`tonKhoCte`) | `dim.phan_khuc <> 'Hàng mới'` | Matrix, KPI GT/SL, tồn xấu |
| **Overview** chart GT tồn / sparkline / top tồn xấu | `<> 'Hàng mới'` | Bucket GT = `sl_30` **theo kho** |
| **Overview** KPI card **SL tồn** (`tonSlKpi`) | **Không** loại `Hàng mới` | `NOT (sl_30=0 AND inventory_qty=0)`; `sl_30` gom **theo SPU** (không tách kho) |
| **Overview** Tổng SPU (cột tồn) | `inventory_qty <> 0` tại `tonAsOf` | Trong `spuActiveTrongKy` |

### Chip FE (lọc thêm khi user chọn)

| Chip | SQL | Tồn kho |
|------|-----|---------|
| Kho | `t.kho = …` | Có |
| Phân khúc | Sau bucket động: `WHERE phan_khuc = chip` (Tồn kho); chart GT tồn tạm tắt chip khi gom bucket | Có / đặc biệt |
| Phân nhóm | `dim.chung_loai` | Có (`dimWhere`) |
| Mã cũ–mới | `dim.ma_cu_moi` (Global) | Có |
| SPU | `spu_key` | Có |

### Phân khúc động (Tồn xấu / Bán chậm…) — **không** dùng `dim.phan_khuc` tĩnh

```
sl_30 = sum(so_luong) từ fact_doanh_thu_moi_nhat
        WHERE ngay ∈ [asOf − 1 tháng, asOf]
        GROUP BY spu_key, kho

0 → Tồn xấu | 1–9 → Bán chậm | 10–29 → Bán thường | ≥30 → Bán chạy
```

*(Chart **DT** theo phân khúc trên Overview có thêm bucket **Hàng mới** từ `ngay_tao_ma` / `dim_product.created_at` — chỉ cho DT, không cho bucket GT tồn.)*

### Loại trừ (không vào tồn chuẩn) — tóm tắt

SL=0 · loại ma ≠ Sản phẩm · TG/DV · chung_loai khác · dim Hàng mới (Tồn kho + chart GT) · kho VN `kho_loai_tru` · kho ngoài 3 kho Global.

*Chi tiết đầy đủ: `SCHEMA_GLOBAL.docx` / `SCHEMA_VIETNAM.docx` → **Phụ lục A**; nguồn: `scripts/schema_catalog_filters.py`.*

---

## DT · Đơn · Hủy/hoàn (tóm tắt)

| Chỉ số | Global | Việt Nam |
|--------|--------|----------|
| **DT chốt** | View đơn POS, loại DV/hộp/bộ đo ni (`notDichVuDtPred`) | Dòng đơn, bỏ `kho_loai_tru`; chốt khi `cancelled_at` null |
| **Số đơn / SL** | Đơn loại `canceled`, `returned` | TT từ `financial_status` + fulfillment |
| **Hủy trong kỳ** | `trang_thai_ten=canceled` + `coalesce(ngay_huy, ngay)` | Ưu tiên hoàn tiền trước hủy; `ngay_huy` từ Sapo |
| **Hoàn trong kỳ** | `returned` / `part_returned` + `ngay_hoan*` | `sync_vn_hoan_huy_dates.js` |

---

## Bộ lọc giao diện

| Chip | Global | Việt Nam |
|------|--------|----------|
| Kho | All = 3 kho POS | All = Sapo trừ `kho_loai_tru` |
| Phân khúc / nhóm | `dim_spu.phan_khuc`, `chung_loai` | `vietnam.dim_spu` |
| Mã cũ / mới | `ma_cu_moi` | Động theo `dim_product.created_at` |
| SPU | `spu_key` | `spu_key` |
| Kỳ | `from`–`to` trên `ngay` fact / asOf tồn | Giống |

---

## View `*_moi_nhat`

| View | Global | Việt Nam |
|------|--------|----------|
| `fact_ton_kho_moi_nhat` | View batch tồn | Matview snapshot + lùi |
| `fact_doanh_thu_moi_nhat` | View từ đơn | Matview từ `order_line` |
| `fact_don_hang_moi_nhat` | View batch đơn | Matview từ `fact_order` |
| `fact_don_hang_ct_moi_nhat` | View dòng đơn | Matview từ `order_line` |
| `dim_spu` | Bảng | Matview |

---

## Trường dữ liệu

### Global — tồn & batch

**`fact_ton_kho`** — grain: `lan_tai`, `ngay`, `kho`, `sku`

| Trường | Mô tả |
|--------|--------|
| `spu_key`, `size` | Style / size |
| `begin_qty`, `import_qty`, `sell_export_qty`, `inventory_qty` | Đầu kỳ / nhập / **xuất trong kỳ** (API `total_export`, âm) / tồn cuối kỳ |
| `inventory_qty` | **SL tồn cuối ngày** |
| `inventory_value` | **GT tồn (VND)** |

**`lich_su_nap`:** `lan_tai`, `bang`, `tu_ngay`, `den_ngay` — đánh dấu batch mới nhất cho view.

### Global — đơn & DT

**`fact_don_hang` → view `moi_nhat`**

| Trường | Mô tả |
|--------|--------|
| `ngay` | Ngày chốt |
| `order_id`, `kho` | Mã đơn, kho |
| `trang_thai_ten` | pending, delivered, canceled, returned, part_returned, waitting… |
| `ngay_xuat`, `ngay_thanh_cong` | Phễu |
| `ngay_huy`, `ngay_hoan`, `ngay_hoan_1p` | Ngày TT hủy/hoàn |
| `tong_sau_giam`, `so_luong` | Tiền / SL đơn |

**`fact_don_hang_ct`:** `spu_key`, `so_luong`, `gia_niem_yet`, `tong_giam_dong`, `so_luong_tra`, …

**`fact_doanh_thu` (batch analytics):** `don_chot`, `so_luong`, `order_revenue_vnd`, `doanh_thu_hoan` — KPI DT Dash dùng view từ đơn.

### Global — dim & khác

**`dim_spu`**

| Trường | Mô tả |
|--------|--------|
| `spu_key`, `ten_san_pham`, `chung_loai`, `loai_ma` | Mã & loại (`Sản phẩm` = vào KPI chuẩn) |
| `phan_khuc`, `ma_cu_moi` | Phân khúc seed, mã cũ/mới |
| `sl_30_ngay`, `loai_tru_doanh_thu` | Snapshot / loại DT |

Khác: `dim_date`, `dim_kho`, `dim_ky_snapshot`, `fact_po`, `snapshot_ton_xau`.

---

### Việt Nam — fact Sapo (ETL)

| Bảng | Trường chính |
|------|----------------|
| **`fact_order`** | `order_key`, `order_name`, `date_key`, `location_key`, `financial_status`, `fulfillment_status`, `cancelled_at`, `total_price`, `ngay_xuat`, `ngay_thanh_cong`, `ngay_huy`, `ngay_hoan`, `ngay_hoan_1p` |
| **`fact_order_line`** | `order_line_key`, `date_key`, `sku`, `spu`, `quantity`, `line_amount`, `net_amount`, `cost_price`, `location_key` |
| **`fact_inventory`** | `snapshot_date`, `location_key`, `variant_key`, `on_hand`, `cost_price`, `inventory_value` |
| **`fact_kho_ngay`** | `ngay`, `kho`, `sku`, `spu_key`, `net`, `nhap`, `ban` |
| **Khác** | `fact_refund`, `fact_purchase_order`, `fact_po_line`, `fact_gold_price` — catalog: `Việt Nam/sql/002_dim_fact_catalog.md` |

**Dim:** `dim_product`, `dim_variant`, `dim_location` (`name` = tên kho), `dim_customer`, `dim_channel`, `dim_staff`, `dim_date`, **`dim_spu`** (matview).

**Cấu hình:** `kho_loai_tru`, `spu_loai_tru_doanh_thu`, `etl_run`.

### Việt Nam — cột view Dash (chuẩn hóa tên Global)

**`fact_ton_kho_moi_nhat`:** `ngay`, `kho`, `sku`, `spu_key`, `inventory_qty`, `inventory_value`

**`fact_doanh_thu_moi_nhat`:** `ngay`, `kho`, `spu_key`, `don_chot`, `so_luong`, `order_revenue_vnd`, `revenue_truoc_hoan`, `doanh_thu_hoan`

**`fact_don_hang_moi_nhat` / `ct`:** cùng tên với Global; trạng thái map từ Sapo.

---

## Vận hành

```bash
# Global — tồn
node scripts/sync_dt_ton.js <from> <to>
# Global — đơn + DT view
node scripts/sync_orders_funnel.js <from> <to>
node scripts/apply_global_order_dt_view.js

# Việt Nam — view
node scripts/apply_vietnam_views.js
node scripts/sync_vn_hoan_huy_dates.js <from> <to>
cd "d:\Cursor\Việt Nam" && python -m etl.sync --resource orders
```

| Nội dung | File |
|----------|------|
| KPI / lọc | `be/lib/queries.js` |
| Cột DB | `be/prisma/schema.prisma` |
| SQL view VN | `scripts/vietnam_setup_views.sql` |

*Cập nhật file này khi đổi `queries.js` hoặc view SQL.*

**Word — tóm tắt:** `docs/DASH_DATA_DICTIONARY.docx` — `python scripts/build_dash_dictionary_docx.py`

**Word — chi tiết từng bảng (Roboto):**

| File | Schema |
|------|--------|
| `docs/SCHEMA_GLOBAL.docx` | `global` — PK/FK, trường, công thức Dash |
| `docs/SCHEMA_VIETNAM.docx` | `vietnam` |

Tạo lại: `cd scripts && python schema_doc_render.py`