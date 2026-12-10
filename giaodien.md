# Blueprint giao diện dash — từ dữ liệu đến UI

Tài liệu này mô tả **cách Global_VCB đang làm** (Pancake POS → Supabase → React), để clone cùng kiểu cho **Sapo**. Không copy cứng tên API POS; giữ **kiến trúc + quy ước UI + định nghĩa KPI**.

Repo tham chiếu: `d:\Cursor\Global_VCB`  
Skill Sapo/BI cũ (Power BI): `sapo-supabase-powerbi-bao-cao`  
Skill dash này: `global-vcb-pancake` / `Global.md`

---

## 1. Kiến trúc tổng (làm Sapo giống hệt lớp này)

```
Nguồn (Sapo export / API)
        │
        ▼
Script sync / load CSV  ──►  Postgres (schema riêng, vd. sapo / global)
        │                         │
        │                         ├── dim_*   (SPU, kho, ngày…)
        │                         ├── fact_*  (versioned + view *_moi_nhat)
        │                         └── snapshot / view nghiệp vụ
        ▼
BE Node (Express + pg)  ──►  /api/<trang>  (SQL aggregate theo filter)
        │
        ▼
FE React (Vite)  ──►  App shell (sidebar + filter bar) + pages + components
```

| Lớp | Global_VCB | Sapo nên làm |
|-----|------------|--------------|
| Nguồn | POS `analytics/sale`, inventory, orders | File Sapo (DT theo SKU, tồn, XNT, PO) hoặc API Sapo |
| Nạp | `scripts/sync_*.js`, `pancake_export.ps1`, `load_supabase.js` | Script trong `scripts/` + CSV UTF-8 BOM |
| DB | schema `global`, view `*_moi_nhat` | schema riêng (vd. `sapo`), cùng pattern versioned |
| BE | `be/server.js` + `be/lib/queries.js` | Clone route/query; đổi nguồn bảng |
| FE | `fe/src/App.jsx` + `pages/*` | Clone layout; đổi nhãn kho / KPI nếu khác |

**Nguyên tắc:** UI **không** đọc file Sapo trực tiếp. Mọi số trên màn = API BE = SQL trên fact đã chuẩn hóa.

---

## 2. Mô hình dữ liệu (bắt buộc có trước khi vẽ UI)

### 2.1 Dim

| Bảng | Vai trò | Cột cốt lõi |
|------|---------|-------------|
| `dim_spu` | 1 dòng / SPU | `spu_key`, `ten_san_pham`, `chung_loai`, `phan_khuc`, `ma_cu_moi`, `spunew`, `active`, `loai_tru_doanh_thu` (nếu có) |
| `dim_kho` | Kho báo cáo | `kho`, `kho_id`, `ma_quoc_gia` |
| `dim_date` | Lịch | `ngay`, tháng/quý/tuần… |

**SPU (Sapo & Global giống nhau):** phần trước dấu `-` đầu của SKU, `TRIM` + `UPPER`  
`N0001-05-S-WH` → `N0001`.

**Phân khúc (gắn dim, không tách bảng):** theo SL bán 30 ngày SPU — Tồn xấu / Bán chậm / Bán thường / Bán chạy / Hàng mới (+ Dịch vụ, Mã trung gian nếu có).

### 2.2 Fact (versioned)

Mỗi lần nạp gắn `lan_tai`. View `*_moi_nhat` = **một lần nạp mới nhất** (tránh cộng chồng kỳ).

| Bảng | Grain | Cột chính | Dùng cho UI |
|------|-------|-----------|-------------|
| `fact_doanh_thu` | ngày × kho × sku | `don_chot`, `so_luong`, `order_revenue_vnd`, `doanh_thu_hoan`, `spu_key` | Overview, PT DT, Phễu chốt, Sản phẩm |
| `fact_ton_kho` | ngày × kho × sku | `inventory_qty`, `inventory_value`, … | Tồn kho, Overview tồn |
| `fact_don_hang` (+ `_ct`) | đơn / dòng đơn | trạng thái, ngày xuất / TC, tiền | Phễu xuất–TC–hoàn |
| `fact_po` | PO × sku | `so_luong_con_thieu`, `han_giao` | Hàng đang về / ETA |
| `snapshot_ton_xau` | kỳ chốt | cohort đẩy tồn | Đẩy tồn xấu / Hành động |

Catalog cột đầy đủ: `scripts/load_supabase.js` → object `TABLES`.

### 2.3 Định nghĩa KPI (khớp nghiệp vụ — đừng để UI tự bịa)

| KPI | Công thức trên dash Global | Khi làm Sapo |
|-----|----------------------------|--------------|
| **Doanh thu** | `SUM(order_revenue_vnd)` **loại** Dịch vụ / `loai_tru_doanh_thu` | Map cột Doanh thu thuần / tương đương; quyết định có trừ DV không |
| **Đơn chốt** | `SUM(don_chot)` theo **từng mã/SKU** (1 đơn nhiều mã → nhiều lượt). Có thể gồm mã DV | Sapo: quyết định đếm **đơn unique** hay **theo dòng mã** — ghi rõ trên UI |
| **SL** | `SUM(so_luong)` cùng filter với DT (thường loại DV) | Cột SL thực Sapo |
| **TB/đơn** | DT (đã loại DV) / đơn chốt | Cùng công thức đã chọn |
| **Xuất / TC / Hoàn** | từ `fact_don_hang` (status), **không** lấy từ fact DT | Sapo: map trạng thái đơn tương đương |

Lịch **Đến ngày** bám `max` ngày doanh thu (`max_dt`), không bị khóa bởi tồn trễ 1 ngày.

---

## 3. Pipeline nạp dữ liệu (Sapo)

### Bước A — Xuất & chuẩn hóa file

Từ Sapo (Downloads `.xlsx` / `.xls`) → CSV **UTF-8 BOM** (`utf-8-sig`), `dtype=str` giữ leading zero:

| File Sapo | Mục đích | Gợi ý bảng |
|-----------|----------|------------|
| Doanh thu theo mã SKU | DT / SL / (đơn nếu có) | `fact_doanh_thu` |
| Tồn kho / Xuất nhập tồn | Tồn cuối / biến động | `fact_ton_kho` |
| Danh sách PO | Hàng đang về | `fact_po` |
| Products export | Bổ sung dim | `dim_spu` |

Chi tiết convert: `Global.md` mục **Xuất Sapo / Shopify → CSV**.

### Bước B — Load DB

```powershell
# Ví dụ pattern Global — Sapo giữ cùng lệnh, đổi schema/env
node scripts/load_supabase.js .\output
```

- Fact: insert batch + `lan_tai` + refresh view `*_moi_nhat`
- Sau load: refresh `dim_spu.phan_khuc` / `active` từ cửa sổ bán + tồn
- Map mã cũ–mới: `scripts/spu_new_map.csv`

### Bước C — (Tuỳ chọn) Sync API thay CSV

Global dùng `node scripts/sync_dt_ton.js from to` kéo POS. Sapo nếu có API: viết `scripts/sync_sapo_*.js` cùng grain bảng — **UI không đổi**.

---

## 4. Backend API (contract FE)

**Server:** `be/server.js`  
**SQL:** `be/lib/queries.js`  
**Auth:** cookie session (`/auth/login`), mọi `/api/*` cần đăng nhập.

### Filter query chung (gắn mọi trang)

| Param | Ý nghĩa |
|-------|---------|
| `from`, `to` | Kỳ báo cáo |
| `kho` | `All` / tên kho |
| `phan_khuc`, `phan_nhom`, `ma_cu_moi`, `spu` | Dim filter |
| `day` / chip ngày | Cross-filter từ chart |
| Phễu thêm | `tuoi_cho`, `lead_bucket`, `cau_noi`, `pheu_buoc`, `do_theo`, `trang_thai` |

### Map trang → API

| Trang FE | API | Payload chính |
|----------|-----|----------------|
| Tổng quan | `GET /api/overview` | `kpi`, `trend`, `byKho`, `byMa`, `daily`, `spuMeta` (byPk, đang bỏ…) |
| Phễu DT | `GET /api/pheu-doanh-thu` | `kpi` (chốt/xuất/TC), `funnel`, `daily`, `byKho`, `bySpu`, bridge… |
| Chi tiết đơn phễu | `GET /api/pheu-orders` | danh sách đơn (không cache dài) |
| Phân tích DT | `GET /api/phan-tich-dt` | KPI + bridge kho/PK/nhóm + KH/NV… |
| Sản phẩm | `GET /api/san-pham` | theo phân khúc / SPU |
| Tồn kho | `GET /api/ton-kho` | tồn theo kho/SPU |
| Đẩy tồn xấu | `GET /api/day-ton-xau` | cohort snapshot |
| Hàng đang về | `GET /api/hang-dang-ve` | PO + flag ETA |
| Hành động | `GET /api/hanh-dong` | ưu tiên xử lý |
| Tra SPU | `GET /api/spu-check`, `/api/spu-by-pk` | lookup / list theo PK |
| Bộ lọc | `GET /api/filters` | bounds ngày, list kho/PK… |

**Perf giữ khi clone Sapo:** cache in-memory BE (~180s), warm lúc start; FE `useApi` SWR + inflight dedupe (**không** abort fetch chung — tránh kẹt “Đang tải…”).

---

## 5. Frontend — khung giao diện

### 5.1 Stack & thư mục

```
fe/src/
  App.jsx              # shell: sidebar, topbar filter, page switch, chips
  main.jsx
  index.css            # token màu, grid, card, responsive
  lib/
    api.js             # fetch + query string filter + memory cache
    useApi.js          # hook loading/error/data
    format.js          # fmt.money, số, %
    charts.js          # config Chart.js (bar/line/doughnut)
    chartFilter.jsx    # click chart → set filter chip
  components/
    Kpi.jsx / SparkKpi.jsx
    DataTable.jsx
    ChartCanvas.jsx
    DateField.jsx
    BadgePk.jsx
    FunnelVisual.jsx / PheuBridgeWaterfall.jsx
  pages/
    Overview.jsx
    PheuDoanhThu.jsx
    PhanTichDt.jsx
    SanPham.jsx
    TonKho.jsx
    DayTonXau.jsx
    HangDangVe.jsx
    HanhDong.jsx
    Login.jsx
```

Local: FE `:5173`, BE `:3847`, `VITE_API_BASE` trống nếu reverse-proxy cùng origin.

### 5.2 App shell (mọi trang giống nhau)

1. **Sidebar** nhóm accordion: Điều hành / Kinh doanh & sản phẩm / Tồn kho & cung ứng  
2. **Topbar:** tiêu đề trang + **Từ ngày / Đến ngày** + seg kho (Tất cả | Nhật | Thái…)  
3. **Chip filter** (kho, PK, SPU, ngày từ chart…) — bấm lại = tắt  
4. **Content:** `page-stack` (flex cột, gap nhỏ ~8–18px)

Mobile ≤1100px: sidebar drawer, KPI 2 cột, bảng scroll ngang.

### 5.3 Danh sách trang & việc của từng màn

| ID | Tên | Layout / tương tác |
|----|-----|-------------------|
| `overview` | Tổng quan điều hành | Hàng KPI (`SparkKpi` + % vs kỳ trước) → chart daily → `grid-2/3`: theo kho \| phân khúc donut+list \| highlight. Bấm PK → list SPU (`/api/spu-by-pk`). Tra mã trong card đang bỏ. |
| `pheu-doanh-thu` | Phễu doanh thu | Toggle phát sinh / nhóm đơn. KPI DT%·đơn%. Phễu tầng + bridge waterfall. Cầu nối \| Theo kho. Bấm hàng → list SPU full width. |
| `phan-tich-dt` | Phân tích doanh thu | So kỳ trước cùng số ngày; bridge kho/PK/nhóm. |
| `san-pham` | Sản phẩm & phân khúc | Bảng/chart theo dim + fact DT/tồn. |
| `ton-kho` | Tồn kho cuối kỳ | Tồn theo `max` ngày tồn trong kỳ. |
| `day-ton-xau` | Đẩy tồn xấu | Cohort snapshot chốt → đo bán sau chốt. |
| `hang-dang-ve` | Hàng đang về & ETA | PO; màu Đỏ quá hạn / Cam ≤7 ngày / Xanh còn hạn. |
| `hanh-dong` | Hành động tuần này | Card tóm tắt + bảng ưu tiên full width. |

### 5.4 Component & quy ước UI

| Thành phần | Quy ước |
|------------|---------|
| **KPI** | Icon nhỏ + số lớn + nhãn; `SparkKpi` thêm sparkline + delta % |
| **Card** | Nền trắng, bo góc nhẹ, padding thấp trên Overview |
| **Bảng** | `DataTable` — **không** `compact` khi cần full width |
| **Chart** | Chart.js qua `ChartCanvas`; click → `chartFilter` |
| **Donut PK** | `cutout` ~64%, slice chỉ `%`, legend list chấm màu bên cạnh |
| **Tiền** | `< 1 tỷ` → `M` (1 chữ số); `≥ 1 tỷ` → `x.xxx tỷ` |
| **Màu PK** | Tồn xấu `#ef4444` · Bán chạy `#22c55e` · Bán chậm `#f59e0b` · Bán thường `#3b82f6` · Hàng mới `#38bdf8` |

### 5.5 Pattern code trang (copy khi thêm màn Sapo)

```jsx
// pages/Xxx.jsx — skeleton
import { useApi } from '../lib/useApi';
import { fmt } from '../lib/format';
import SparkKpi from '../components/SparkKpi';
import DataTable from '../components/DataTable';
import ChartCanvas from '../components/ChartCanvas';

export default function Xxx({ filters }) {
  const { data, error, loading } = useApi('/api/xxx', filters);
  if (loading && !data) return <div className="muted">Đang tải…</div>;
  if (error) return <div className="error">{String(error.message || error)}</div>;
  return (
    <div className="page-stack">
      {/* KPI row → chart → grid bảng */}
    </div>
  );
}
```

Thêm trang: 1) hàm SQL trong `queries.js` 2) route `server.js` 3) `PAGES` trong `App.jsx` 4) file `pages/…`.

---

## 6. Checklist làm dash Sapo “giống như này”

### Dữ liệu
- [ ] Chọn schema Postgres riêng; tạo dim + fact + `*_moi_nhat`
- [ ] Chuẩn hóa CSV Sapo (UTF-8 BOM, SKU text)
- [ ] Grain DT: **ngày × kho × sku** (hoặc ngày × sku nếu Sapo không có kho trên file DT)
- [ ] Ghi rõ: đơn chốt = unique hay theo mã
- [ ] `dim_spu.phan_khuc` + danh sách loại trừ DT
- [ ] Một script load + (tuỳ chọn) sync định kỳ

### BE
- [ ] `/api/filters` trả min/max ngày, list kho/PK
- [ ] `/api/overview` đủ KPI + byKho + daily + byPk
- [ ] Filter `from/to/kho/...` dùng chung helper (như `factFilters`)
- [ ] Cache ngắn + không crash khi pool idle reset

### FE
- [ ] Login + cookie
- [ ] Shell: sidebar nhóm + date + kho + chips
- [ ] Overview trước (KPI → chart → kho/PK)
- [ ] `fmt.money` + màu PK thống nhất
- [ ] Chart click filter
- [ ] Responsive drawer

### Đối chiếu số
- [ ] Một kỳ mẫu: cộng DT/SL trên DB = file Sapo / báo cáo Sapo
- [ ] Ô đơn trên UI = đúng định nghĩa đã chọn (unique vs theo mã)
- [ ] Tồn: ngày tồn có thể trễ DT — lịch không bị kẹt

---

## 7. File nên mở khi triển khai

| Việc | File |
|------|------|
| Schema / load | `scripts/load_supabase.js`, `scripts/README.md` |
| Sync mẫu (POS) | `scripts/sync_dt_ton.js`, `scripts/sync_orders_funnel.js` |
| Query KPI | `be/lib/queries.js` |
| Route | `be/server.js` |
| Shell UI | `fe/src/App.jsx`, `fe/src/index.css` |
| Overview | `fe/src/pages/Overview.jsx` |
| Phễu | `fe/src/pages/PheuDoanhThu.jsx` |
| API FE | `fe/src/lib/api.js`, `useApi.js`, `format.js` |
| Kiến thức dash | `Global.md` |
| Kiến thức Sapo–BI | skill `sapo-supabase-powerbi-bao-cao` |

---

## 8. Khác biệt cần nhớ khi đổi nguồn POS → Sapo

| Chủ đề | Pancake (Global_VCB) | Sapo |
|--------|----------------------|------|
| Nguồn DT | API analytics/sale realtime | Export theo kỳ / “30 ngày gần nhất” |
| Kỳ chồng | Ít (sync theo `from–to`) | File 30 ngày **chồng kỳ** — không cộng nhiều `ky_bao_cao` |
| Kho trên DT | Có `warehouse_id` | Nhiều file DT **không có kho** → chọn kho lúc xuất hoặc chỉ filter tồn |
| Đơn chốt | `success_order_count` theo Variation | Cột đơn trên file (nếu có) hoặc đếm từ đơn hàng |
| Phễu xuất–TC | Orders API POS | Cần export/API trạng thái đơn Sapo tương đương |
| UI | Giữ nguyên shell/pages | Đổi nhãn, kho, và map field SQL |

**Mục tiêu clone:** cùng cảm giác điều hành (KPI → chart → kho/PK → drill SPU), cùng lớp dữ liệu sạch; chỉ thay đường ống Sapo vào fact.
