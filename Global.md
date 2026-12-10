---
name: global-vcb-pancake
description: >-
  Dash Global_VCB — React FE + Node BE trên Supabase (schema global): clone/sync từ
  D:\Cursor\Global\pancake\web, login admin/member, CI/CD Docker Hub → Railway, chart
  click filter, sửa layout Overview, chạy local BE :3847, xuất file Sapo (.xlsx/.xls)
  sang CSV UTF-8 BOM để up Supabase. Dùng khi làm Global_VCB, Pancake BI, đồng bộ UI
  Global, deploy BE, pool Postgres, hoặc chuẩn hóa export Sapo.
---

# Global — Pancake BI (Global_VCB)

## Khi nào dùng skill này

- Repo **Global_VCB** (`fe/` Vite React, `be/` Express + `pg`).
- **Nguồn UI/logic tham chiếu:** `D:\Cursor\Global\pancake\web` (vanilla) — khi sync trang mới, query API, chart onClick/legend filter.
- Không nhầm với skill **sapo-supabase-powerbi-bao-cao** (pipeline Sapo → Supabase cũ / Power BI); skill này tập trung **ứng dụng dashboard** và vận hành local/CI.

---

## Cấu trúc & cổng local

| Thành phần | Đường dẫn | Mặc định |
|------------|-----------|----------|
| Frontend | `fe/` | `http://localhost:5173`, `VITE_API_URL` trỏ BE |
| Backend | `be/` | `http://localhost:3847` |
| Env BE | `be/.env` | `SUPABASE_DB_URL`, `DB_SCHEMA=global`, `FE_ORIGIN`, `AUTH_USERS` |
| Login | FE + `/api/login` | `admin:Vienchibao@6688`, `member:Member2026` (đổi trong `AUTH_USERS`, format `user:pass\|user2:pass2`) |

Chạy BE: `cd be && npm run build && npm start` (NestJS + Prisma; dev: `npm run start:dev`). FE: `cd fe && npm run dev`.

**Migrate DB (Railway/CI):** workflow deploy BE chạy migrate; local có script migrate trong `be/`.

---

## CI/CD BE (GitHub Actions)

Luồng: push `be/**` → build image → **Docker Hub** → trigger **Railway** redeploy.

Secrets cần (user tự set trên GitHub / Railway — agent không có quyền `gh` admin):

- `DOCKER_USERNAME`, `DOCKER_PASSWORD`
- `RAILWAY_TOKEN`, biến service Railway tương ứng
- `DATABASE_DIRECT` (connection Postgres cho migrate)

Giữ login + bảo vệ API sau deploy; không commit `.env`.

---

## Đồng bộ từ Global (pancake/web)

1. **Query SQL / aggregation:** `be` — file queries (hoặc module queries), route trong `server.js`, cache params theo filter FE.
2. **Trang mới:** port `render*` → React page trong `fe/src/pages/`, dùng `useApi`, `fmt`, `DataTable`, `ChartCanvas`.
3. **Filter toàn app:** `App.jsx` — ngày, kho (seg All/…), mã cũ-mới, SPU search; `api.js` gửi query string.
4. **Chart filter:** `chartFilter` context — click cột/trục/doughnut legend → set filter chip trên topbar.

Trang đã sync (tham khảo): Overview, PhanTichDt, DayTonXau, HanhDong + các trang dash gốc.
- **Tồn kho cuối kỳ:** khóa 1 viewport (`main` 100dvh overflow hidden); chỉ bảng top tồn xấu (và chi tiết ô) cuộn trong card + thead sticky — không scroll cả trang.
- **Hiệu quả đẩy tồn xấu:** khóa 1 viewport — **Chi tiết cohort** cuộn trong bảng (thead sticky), không scroll cả trang.
- **Hàng đang về:** KPI 4 ô + 3 card ETA; chart ~150px; khóa 1 viewport — **Chi tiết PO** cuộn trong bảng (thead sticky), không scroll cả trang.

**Phân tích DT layout (gọn):** gap 6px; bridge `grid-3`; kênh = **một bảng** (DT kỳ / trước / Chênh lệch / Đơn) cạnh **KH theo đơn/DT** full list (không LIMIT; `sqlOrderHasHangBan` + DT sạch — bỏ đơn chỉ bộ đo ni / hộp / DV) trong khung `pt-fill` max-height = kênh (`min(280px,36vh)` + scroll, kể cả `.pt-match-row`); rồi **Chi tiết đơn hủy | hoàn** (`pt-huy-hoan` 50/50, trống OK); dưới cùng **Nhân viên ngôi sao**. KPI trên: DT / **Số đơn** / **Số sản phẩm** / **Đơn hủy** / **Đơn hoàn** / Retention — **bỏ** hàng KPI giảm giá / niêm yết / giá vàng (trùng DT hoặc chưa nạp). **NV ngôi sao:** Đơn = cùng rule KPI Số đơn (trừ `canceled`/`returned`), gán `nv_ban`; DT = `sqlOrderDtClean`. Hủy·hoàn so kỳ trước: mũi tên + N, vd. `↑ 3 so với cùng kỳ tháng trước (4)`. Click KPI hủy|hoàn → popover NV chăm sóc. **Số PO / Lead time…** → Hàng đang về.

**Hành động:** layout mock — bar Kỳ chốt + realtime; 3 card tóm tắt (mã/tồn/GT + badge thiếu·sắp hết·còn, bấm `scrollIntoView` — **không** dùng `href="#…"` để tránh lệch hash trang); bảng **Ưu tiên** full width; dưới `grid-2` Theo dõi | Xả tồn (compact scroll). Note topbar: theo dõi danh mục ưu tiên tại chốt.

**Responsive (điện thoại/tablet ≤1100px):** sidebar drawer (☰ + backdrop, Esc đóng); topbar sticky blur; bộ lọc panel card (≤900px); KPI 2 cột, spark ẩn ≤560px; chart/table/Hành động 1 cột dễ đọc; safe-area; bảng font lớn hơn + scroll touch.

**Safari iOS trắng màn hình:** Vite 6 mặc định target Safari/iOS ≥16.4 — máy cũ hơn không parse bundle → trắng. Fix: `fe/vite.config.js` `build.target: ['es2019','safari13','ios13']` + ErrorBoundary trong `main.jsx`.

**Safari iOS `unauthorized`:** FE Vercel gọi thẳng BE Railway = cookie third-party → Safari chặn. Fix: `fe/vercel.json` rewrite `/api`+`/auth` → Railway; **`VITE_API_BASE` để trống** (xóa biến trên Vercel nếu đang set URL Railway). Login kiểm tra `/api/me` sau khi đăng nhập; API 401 → về màn login.

---

## FE — Layout Phễu doanh thu

- Toggle **Theo ngày phát sinh** | **Theo nhóm đơn** (`do_theo`) nằm trái topbar cùng bộ lọc; không chữ giải thích mode. KPI **DT % · đơn %**.
- **Phát sinh & nhóm đơn:** cùng layout dark — title **Phễu doanh thu** (không lặp subtitle mode; đã có toggle bộ lọc); palette `#1a4db3` / `#0095f6` / `#00a86b`.
- Cross-filter Phễu (chip, bấm lại = tắt): tuổi chờ, lead_bucket, cau_noi, pheo_buoc, day/kho/spu. **Tuổi chờ + bảng SPU** cùng lọc DV/hộp (giữ TG).
- Layout gọn 1 trang: gap 6px; chart mid **Tuổi chờ** flex lấp cao theo phễu (grid + baseline, bo góc trên cột); bảng cầu nối/kho max ~140px; lead chart hiện nhãn số đơn trên cột. **Cầu nối | Theo kho** `grid-2`; bấm cầu nối → SPU full width.

File: `fe/src/pages/PheuDoanhThu.jsx`, `FunnelVisual.jsx`, `PheuBridgeWaterfall.jsx`, `fe/src/index.css`.

## FE — Layout Overview (lỗi hay gặp)

**Triệu chứng:** bảng “Chi tiết theo kho” chỉ rộng nửa card; hai card “kho” và “Tổng SPU” dính sát; “Danh sách đang bỏ” bị cắt cột khi xếp ngang.

**Nguyên nhân đã xử lý:**

- `DataTable` prop `compact` + CSS `.table-wrap.compact { width: fit-content }` → bảng không full width — **không dùng compact** cho bảng kho / đang bỏ.
- Margin chỉ áp `.content > .card` trong khi Overview bọc trong wrapper → **không có khoảng cách giữa card**.

**Chuẩn hiện tại:**

- Wrapper trang: `className="page-stack overview-page"` — gap 8px; chart hàng trên ~188px; bảng đang bỏ max ~320px; không note topbar; không “cái”.
- KPI **Số đơn** / **Số sản phẩm**: `fact_don_hang`+ct, chỉ loại `canceled`+`returned` (khớp POS). 1–26/11: Thái **531/1288**, Nhật **317/494**. Không trừ DV/hộp/bộ đo ni trên 2 KPI này. Cùng rule: Overview KPI + bảng kho, PT DT, bước đầu Phễu (đổi tên hết «Đơn chốt»). DT lọc DV/hộp/bộ đo ni nhưng **giữ XIVANGVANG** (`phan_khuc=Xi` + allowlist `SPU_GIU_DT` / `sqlGiuDtPred`, không xếp bán chạy/chậm). NV chăm sóc hủy·hoàn trên PT DT.
- **Phễu «DT chốt» (phát sinh):** cùng Overview — `sum(order_revenue_vnd)` `fact_doanh_thu` + `notDichVuDt` (giữ XIVANG). Số đơn trên đỉnh phễu vẫn từ `fact_don_hang` trừ hủy/hoàn. Xuất/TC DT vẫn `sqlOrderDtClean` theo `ngay_xuat` / `ngay_thanh_cong`. Chart daily DT chốt = fact.
- Donut: center clip + font scale; slice chỉ `%`; `cutout` ~64%.
- **Phân khúc SPU:** donut (ẩn legend Chart) + list chấm màu/số mã; bấm mục/slice → danh sách SPU.
- **Sidebar accordion:** bấm nhóm để xổ/thu từng nhóm (mở nhiều nhóm cùng lúc được); **đúp chuột** một nhóm = mở cả 3 / đúp lại = thu cả 3. Trang active tô xanh nhạt.
- Bảng dưới chart: `grid-2` 50/50 — **Chi tiết theo kho** | **Phân khúc SPU** (donut); không ô highlight Doanh thu kỳ này.
- **Tổng SPU UI:** bảng phân khúc chỉ hàng tính vào tổng. Mã không tính (DV/TG/thủ công…) chỉ ở **Danh sách đang bỏ** + Tra mã — không lặp dưới bảng phân khúc.
- **Đơn/SP KPI Overview** = đơn unique + `sum(ct.so_luong)` trên đơn hàng, trừ hủy/hoàn. (Cũ: `don_chot` Product analytics — lệch SL vì hộp/DV.)
- **DT** loại **Dịch vụ/Đặt hàng** + **bộ đo ni** (C500391).
- **TC Overview / POS SKU:** `ngay` tạo trong kỳ + `trang_thai_ten='delivered'` (`sqlTcPred`) — JP ~221M / Thái ~332M kỳ 1–26/11.
- **TC Phễu phát sinh / cầu nối:** `ngay_thanh_cong` ∈ kỳ (`sqlTcEventPred`). Identity: xuất_kỳ − chưa_TC + (xuất trước & TC kỳ) = TC. (1–26/11 All: 686−119+48=615 đơn). Không dùng `sqlTcPred` trên Phễu — sẽ về 0 “xuất trước TC” và lệch ô TC.
- Xuất/TC DT loại tỷ lệ dòng **DV + Hộp/Phụ kiện**/bộ đo ni (TG giữ). Chốt Phễu = Product-level + cùng rule. **Tuổi chờ chưa xuất:** chỉ đơn có ≥1 dòng hàng bán (không đếm đơn chỉ hộp/DV); bảng SPU cùng rule.
- **TB/đơn** = DT / lượt mã chốt (Product-level). Tooltip `TIP_TB_DON`.
- **DT mã trung gian:** chỉ KPI Tổng quan; không khung cảnh báo trên trang Sản phẩm.
- **Nav Kinh doanh:** **Sản phẩm & phân khúc** trước **Chi tiết doanh thu** (đổi tên từ Phân tích DT; route `phan-tich-dt` giữ).
**Sản phẩm & phân khúc:** KPI 5 ô — DT kỳ · SPU có bán · **DT mã trung gian** · **DT XIVANGVANG** · Nhóm 80% DT (bỏ `% DT top 20%`). DT kỳ vẫn gồm Xi, loại TG. Donut phân khúc: `cutout` 64%, nhãn `%`, **không hiện Xi**/TG/DV; legend có số + %. Bấm nhóm → `/api/spu-by-pk`. Top DT / tồn xấu giữ.
- **Tồn kho cuối kỳ:** KPI Spark (GT/SL/% GT xấu/SPU×kho xấu + spark/Δ kỳ trước). Matrix kho×PK có **Tổng GT**, bấm ô → `/api/ton-kho-chitiet` (SPU + đang về + tồn dự kiến). Bảng top tồn xấu (heat GT), bỏ KPI strip theo kho.
- **Phễu phát sinh UI:** KPI 3 ô chỉ DT (+% kỳ trước); **không** sub số đơn (đã có trên phễu). `funnel_split` đếm **đơn** (tạo kỳ − chưa xuất = xuất từ chốt). Legend ngày `DD/MM`. Chart daily `tension:0`, `y.min:0`. Callout chưa TC không gắn nhãn trong/trước kỳ (nhãn đó ở tầng xuất).
- **Phân khúc “(trống)”** = SPU có bán nhưng chưa có `dim_spu`. Bổ sung: `node scripts/seed_dim_spu_missing.js` (đã nạp B0084/N9309/D9097/N9311).
- **Cửa sổ SL xếp `phan_khuc`:** `ngay_chot_ton − 29` → chốt (đủ ~30 ngày). **Không** cắt đầu tháng — cắt đầu tháng khi chốt đầu tháng mới sẽ đẩy gần như hết sang Tồn xấu.
- **Kênh trống** (`kenh` null/blank trên đơn) = **Web** (khách tự vào mua) — PT DT / hủy-hoàn.
- **Lệch web↔POS thường gặp:** (1) FX JPY/THB→VND; (2) web đã lọc DV còn POS footer chưa; (3) SL bán = `product_count`/`so_luong` — JP trước lọc DV = **374**, Thái = **685**; sau lọc DV web JP **367** / Thái **603** (DV Thái ~82).
- **fmt:** nghìn dấu `.`, thập phân dấu `,` (`vi-VN`). `money`: &lt;1 tỷ → `M`; ≥1 tỷ → `2,561 tỷ`. Sidebar Điều hành: **Tổng quan** đầu nhóm (trang mặc định).
- KPI Overview: icon + card bo góc, padding thấp trên Overview.
- **Danh sách SPU** chỉ hiện khi bấm phân khúc (bấm lại = tắt); cột **Tiêu chí xếp**. API `/api/spu-by-pk`.

File chính: `fe/src/App.jsx`, `fe/src/pages/Overview.jsx`, `fe/src/components/Kpi.jsx`, `fe/src/index.css`.

---

## BE — Postgres pool & lỗi

**Đã có:** `pool.on('error', …)` log `Postgres pool idle client error` — client idle bị reset không làm crash process.

| Lỗi | Ý nghĩa | Hướng xử lý |
|-----|---------|-------------|
| `read ECONNRESET` | Supabase pooler đóng connection idle | Log + request tiếp theo lấy client mới; restart BE nếu treo |
| `ENOTFOUND aws-0-…pooler.supabase.com` | Mạng/DNS/VPN | Kiểm tra mạng, `SUPABASE_DB_URL` trong `be/.env` |
| `EADDRINUSE :3847` | BE đã chạy | Không start thêm; hoặc kill process giữ port rồi start một instance |

Restart BE (PowerShell): kill process port 3847 nếu cần, `node server.js` trong `be/`. Shell nền Cursor đôi khi báo exit `4294967295` dù BE vẫn sống — kiểm tra bằng `EADDRINUSE` hoặc gọi API.

**Schema:** `DB_SCHEMA` / `global` — helper `fq('table')` trong `be/lib/db.js`.

**Schema cleanup (1/12/2026):** đã DROP `dim_sku_attrs`, `ton_xau_chot`, view `fact_don_hang_bi` / `fact_don_hang_ct_bi` / `vw_doanh_thu_tong` (không còn code/PBI dùng). Prune mọi batch `lan_tai` cũ trên fact (chỉ giữ max theo `lich_su_nap`) + index `(lan_tai, ngay, kho)` / status / spu + `VACUUM FULL` → `fact_ton_kho` ~68MB→3.4MB, `fact_don_hang*` ~50MB→5MB. Chạy lại: `node scripts/cleanup_global_schema.js`. **Không** xóa `dim_muc_tieu` (Power BI / `export_sheet`).

**Perf (load nhanh hơn):**
- `/api/filters`: bỏ `array_agg(DISTINCT ngay)`; sinh `data_days` trên Node; query song song; cache BE 10 phút.
- `/api/overview`: `tonAsOf` tính 1 lần; SPU active không còn correlated `max(ngay)`; ~14 query chạy `Promise.all` qua pool.
- `/api/pheu-doanh-thu`: KPI/daily + đuôi (chua/SPU/kho/bridge/split/lead) song song qua pool (bỏ `withDb` giữ 1 connection); bench ~460ms (trước ~930ms).
- Cache API in-memory 180s (filters 600s); warm cache lúc BE start; FE memory 120s + inflight dedupe + stale-while-revalidate (`peekApi`/`useApi`). Inflight **không** abort fetch chung (tránh StrictMode hủy request → kẹt “Đang tải…”).
- FE: không fetch trang trước khi `rangeReady` (tránh double-query DEFAULT→clamp); nhớ kỳ lọc trong `sessionStorage`. Bench: `node scripts/bench_api_timing.js`.

---

## Xuất Sapo / Shopify → CSV (up Supabase)

**Mục tiêu:** file trong `Downloads` (`.xlsx` hoặc `.xls` Sapo) → `.csv` **UTF-8 BOM** (`utf-8-sig`) cùng thư mục, giữ tên gốc đổi đuôi.

**Python (Windows):** `pandas`, `openpyxl` (xlsx), `xlrd` (xls thật). Nếu thiếu: `pip install pandas openpyxl xlrd`.

**Đọc file:**

- `.xlsx` → `pd.read_excel(path, dtype=str)` (một sheet → một `.csv`; nhiều sheet → `tên__SheetName.csv`).
- `.xls` Sapo thường là Excel binary → `read_excel` + engine `xlrd`; nếu fail thử `pd.read_html` (export HTML giả .xls).

**Ví dụ one-liner (một file, một sheet):**

```python
from pathlib import Path
import pandas as pd
src = Path(r"C:\Users\Admin\Downloads\file.xlsx")
df = pd.read_excel(src, dtype=str)
df.to_csv(src.with_suffix(".csv"), index=False, encoding="utf-8-sig")
```

**Loại file đã làm trong project:**

| Nguồn | Gợi ý bảng / mục đích |
|-------|------------------------|
| `products_export_*.xlsx` | Danh mục sản phẩm |
| `xuat_file_bao_cao_doanh_thu_theo_ma_sku_*.xls` | Doanh thu SKU |
| `xuat_file_bao_cao_ton_kho_*.xls` | Tồn kho |
| `xuat_file_bao_cao_xuat_nhap_ton_*.xls` | Xuất nhập tồn |
| `Danh_Sach_PO_*.xlsx` | PO — chỉ CSV local, không bắt buộc up |

Upload Supabase: Table Editor → Import CSV; map cột, kiểu số/text; thêm `ky_bao_cao` nếu theo quy ước kỳ (xem skill Sapo–Supabase).

---

## Đọc lại MD mỗi lần làm việc

Agent **không nhớ suông** từ chat cũ. Mỗi lần bắt đầu việc:

1. `AGENTS.md` — quy tắc làm việc.
2. `Global.md` (file này) / skill `global-vcb-pancake` — kiến thức dash, sync, BE, layout.
3. `scripts/README.md` — khi đụng script/sync/CSV; **cấm** rải file ra root.
4. Có kiến thức mới → bổ sung vào đúng MD trước khi dừng.

## scripts/ — sync · check · seed · ops · data

**Toàn bộ** script + map CSV/JSON phụ trợ nằm trong **`scripts/`**. Catalog: `scripts/README.md`.

- Sync: `node scripts/sync_dt_ton.js …`, `node scripts/sync_orders_funnel.js …` (env `be/.env`). Lần kéo chuẩn gần nhất: **2026-10-01→2026-12-02** (DT+tồn) và **2026-09-01→2026-12-02** (đơn); `max(ngay)` moi_nhat = **02/12**.
- Check/seed/ops: `node scripts/<file>.js`. Seed thử: `node run_draft.js <seed_….js>` → `global_draft`.
- Map SPU: `scripts/spu_mapping.csv`, `scripts/spu_new_map.csv` (+ raw/json).
- Root chỉ còn launcher: `run_draft.js`, `pancake_export.ps1` — **không** tạo `.js`/`.csv` lẻ ở root.
- Đối chiếu KPI / hủy-hoàn / AOV / bounds → dùng script có sẵn trong `scripts/` trước khi viết query mới.

## Checklist agent

**Sync UI từ Global:** diff render + CSS gốc → React component; không phá login/CI.

**Sửa layout Overview:** `page-stack` + `overview-left-stack` (kho → đang bỏ + Tra mã giữ/bỏ); cột phải Tổng SPU/phân khúc; đang bỏ không cột phân khúc.

**BE down:** đọc log terminal → DNS/pool → restart một process :3847.

**Đổi export sang CSV:** `dtype=str` giữ mã SKU/leading zero; `utf-8-sig` cho Excel VN.

**Commit/push:** chỉ khi user yêu cầu; không commit `.env`.

---

## Liên kết trong máy CamSang

- App: `d:\Cursor\Global_VCB`
- UI gốc: `D:\Cursor\Global\pancake\web`
- Skill pipeline Sapo/BI: `sapo-supabase-powerbi-bao-cao` (trong synced skills)