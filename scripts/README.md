# scripts/ — sync · check · seed · probe · ops · data

Mọi script vận hành / one-off / map CSV-JSON phụ trợ nằm **ở đây**. Không tạo file `.js` / `.ps1` / `.csv` lẻ ở root repo.

**Mỗi lần làm việc liên quan scripts:** đọc lại file này + `AGENTS.md` (không dựa trí nhớ phiên trước). Kiến thức mới → ghi thêm vào catalog dưới.

Env từ `be/.env`. Output CSV nạp DB mặc định: root `output/` (thư mục tạm, có thể tạo lại).

```powershell
node scripts/sync_dt_ton.js 2026-10-01 2026-12-02
node scripts/sync_orders_funnel.js 2026-09-01 2026-12-02
node scripts/load_supabase.js .\output
node scripts/check_aov.js
node run_draft.js seed_snapshot_tu_thang_10.js   # ép DB_SCHEMA=global_draft
.\pancake_export.ps1                             # vẫn gọi từ root; map + load trong scripts/
```

**Được phép ở root:** `fe/`, `be/`, `AGENTS.md`, `Global.md`, `package.json`, `docker-compose.yml`, `run_draft.js` (launcher), `pancake_export.ps1` (entry export POS).

---

## CẤM rải file ra root

| Được | Không được |
|------|------------|
| Script mới → `scripts/` | `check_*.js`, `seed_*.js`, `_probe_*`, `sync_*.js` ở root |
| Map SPU / CSV phụ trợ → `scripts/` | `spu_*.csv`, `spu_*.json` ở root |
| Runtime app → `fe/`, `be/` | One-off debug SQL/JS nằm cạnh `package.json` |
| Ghi catalog 1 dòng vào README này | Tạo script rồi bỏ quên không document |

Agent: trước khi `Write` file `.js`/`.csv` mới ở root → dừng, đặt vào `scripts/`, cập nhật bảng dưới.

---

## Kiến thức nhanh (đối chiếu POS / dash)

| Khái niệm | Nguồn đúng | Ghi chú |
|-----------|------------|---------|
| Doanh thu / Đơn chốt / SL | `global.fact_doanh_thu` / `_moi_nhat` | Nhật = **CÓ VAT**. Đếm đơn Product-level (cách POS). KPI web **loại DV + bộ đo ni** → đơn thấp hơn footer POS 484/1233 |
| Xuất / Thành công / Hủy / Hoàn | `global.fact_don_hang` | Xuất = `ngay_xuat`. **Overview TC** = `ngay` tạo + `delivered` (`sqlTcPred`). **Phễu phát sinh TC** = `ngay_thanh_cong` ∈ kỳ (`sqlTcEventPred`) — cầu nối 686−119+48=615 (All 1–26/11). Hoàn = `returned` |
| Check cầu nối Phễu TC | `node scripts/check_pheu_bridge.js` / `_check_pheu_bridge_all.js` / `_smoke_pheu_tc.js` | Identity xuất − chưa_TC + xuất_trước_TC = TC; smoke HTTP sau restart BE |
| Check TC Nhật | `node scripts/_check_tc_jp.js` | So Overview created+delivered vs event `ngay_thanh_cong`; SL JP trước/sau lọc DV |
| Check SL/TC vs POS API | `node scripts/_check_sl_tc_pos.js` | SL chốt web vs POS; thử `success_record` / filter status=3 |
| Check % KPI vs kỳ trước | `node scripts/_check_trend_pct.js` | SL / DT TG kỳ hiện vs 26 ngày trước (vd JP +95% / +1058%) |
| Check DT mã trung gian | `node scripts/_check_tg_trend.js` | TG All 1–26/11 vs 6–31/10 → +407.8%; khớp POS; chỉ SPU `MATRUNGGIANBAC` |
| Check phân khúc (trống) | `node scripts/_check_pk_trong.js` | SPU bán có DT nhưng không có trong `dim_spu` |
| Seed SPU thiếu vào dim | `node scripts/seed_dim_spu_missing.js` | Upsert SPU bán thiếu dim + refresh `phan_khuc` (đã nạp B0084/N9309/D9097/**N9311**); cửa sổ SL = chốt−29 (không cắt đầu tháng); giữ **Xi** |
| Gán phân khúc Xi (xivangvang) | `node scripts/set_xivangvang_phan_khuc_xi.js` | `DỊCH VỤ XI VÀNG…` / XIVANGVANG → `phan_khuc=Xi` (tính DT, không bán chạy/chậm) |
| Check bounds hủy/hoàn | `node scripts/_check_don_hang_bounds.js` | Thái 1–26/11 vs 6–31/10: hủy 1←6 (−83%), hoàn 8←33 (−76%) — đã có data T10 |
| Sync đơn → hôm nay | `node scripts/sync_orders_funnel.js 2026-09-01 2026-12-02` | Refresh `fact_don_hang` (moi_nhat = lan_tai mới nhất). Đã kéo **02/12/2026** |
| Tồn | `global.fact_ton_kho*` | `axis_max.ton` riêng; **lịch Đến ngày** bám `max_dt` (không LEAST với tồn — tồn trễ 1 ngày không khóa lịch) |
| Schema | `DB_SCHEMA` hoặc `global` | Draft: `node run_draft.js <seed…>` → `global_draft` |
| Sync DT+tồn | `scripts/sync_dt_ton.js` | Analytics sale + inventory → fact. Default `to` = hôm nay VN; đã kéo **02/12/2026** |
| Sync phễu đơn | `scripts/sync_orders_funnel.js` | Orders → fact_don_hang / _ct |
| Dọn schema (1/12) | `node scripts/cleanup_global_schema.js` | DROP object không dùng + prune `lan_tai` cũ (giữ batch `lich_su_nap` mới nhất) + index + `VACUUM FULL`. Đã xóa: `dim_sku_attrs`, `ton_xau_chot`, `fact_don_hang_bi`, `fact_don_hang_ct_bi`, `vw_doanh_thu_tong`. Giữ: fact/`_moi_nhat`, dim_*, `snapshot_ton_xau`, `dim_muc_tieu` (PBI) |
| Audit object | `node scripts/_audit_global_schema.js` | Liệt kê table/view + name-match repo |
| Đối POS sau sync (1/12) | `1–26/11/2026` | Raw Product-level (trước lọc DV): JP **484**/981.8M · Thái **1233**/1.576B = footer POS Chi tiết. KPI web sau lọc DV+bộ đo ni thấp hơn |

---

## Sync (kéo POS → DB)

| File | Việc |
|------|------|
| `sync_dt_ton.js` | POS analytics/sale + inventory → `fact_doanh_thu` / `fact_ton_kho` |
| `sync_orders_funnel.js` | POS orders → `fact_don_hang` / `fact_don_hang_ct` (xuất/TC/hủy/hoàn) |

---

## Data map (CSV / JSON)

| File | Việc |
|------|------|
| `spu_mapping.csv` | Map tay `spu_goc` → `spu_key` (ưu tiên trong `pancake_export.ps1`) |
| `spu_new_map.csv` | Cặp mã cũ→mới → `spunew` (`load_supabase.refreshDimSpuNew`) |
| `spu_new_map_raw.csv` | Raw nguồn map (tham chiếu) |
| `spu_new_pairs.json` | Cặp spunew dạng JSON (tham chiếu) |

---

## Seed (ghi DB — cẩn thận)

Chạy thẳng → schema `global` (trừ khi `run_draft.js`). Prefer draft trước khi đụng production.

| File | Việc |
|------|------|
| `seed_snapshot_dau_thang.js` | Snapshot tồn xấu = ngày 1 tháng của ngày tồn chốt |
| `seed_snapshot_tu_thang_10.js` | Cohort Tồn xấu kỳ 10: chốt 30/10, đo đẩy sau ngày chốt |
| `seed_snapshot_hop_thang.js` | Họp/chốt list (`SNAP_DATE`); đo đẩy từ ngày sau chốt |
| `seed_cohort_draft.js` | BanNhap/`global_draft`: đóng băng cohort tồn xấu |
| `chot_snapshot_ton_xau_kho.js` | Chốt `snapshot_ton_xau` **theo kho** 1 ngày (arg `YYYY-MM-DD`, mặc định ngày tồn mới nhất). Tồn xấu = SL bán 1 tháng tại kho = 0 (giống `tonKhoCte`). DELETE+INSERT đúng ngày đó, giữ kỳ khác; không đụng view `vw_day_ton_xau` |

---

## Check (chỉ đọc / so số)

| File | Việc |
|------|------|
| `check_aov.js` | TB/đơn theo kho |
| `check_overview_match.js` / `check_overview_sl.js` | Đối chiếu Overview vs fact |
| `check_max_dates.js` | Max ngày / bounds filter |
| `check_schemas.js` | Liệt kê schema |
| `check_don_chot_cmp.js` | So đơn chốt |
| `check_don_huy_hoan.js` (+ `2`, `3`) | Đếm hủy/hoàn (đối POS) |
| `check_huy_nov.js` | Hủy tháng 11 |
| `check_don_pos.ps1` | API analytics sale POS Thái/Nhật |
| `check_mtd_nov.js` | MTD tháng 11 |
| `check_day_oct1.js` / `check_push_oct.js` | Ngày / đẩy tồn tháng 10 |
| `check_122.js` / `check_127.js` | Case số liệu cụ thể |
| `check_spu_190.js` / `check_b001268.js` | Một SPU / mã |
| `check_blank_chung_loai.js` / `check_blank_detail.js` | Blank chủng loại / chi tiết |
| `check_feedback_data.js` | Data feedback |
| `check_prune.js` | Kiểm trước/sau prune |
| `check_hang_moi_sample.js` | Lấy mẫu mã **Hàng mới** + lý do (nhập đầu / tạo mã trong cửa sổ) |
| `check_pheu_jp_tc_vs_xuat.js` | Nhật 1–26/11: DT TC vs xuất (đơn TC xuất trước kỳ) |
| `check_pheu_bridge.js` | Verify bridge waterfall + `nhom_don` + pheoOrders |
| `check_pheu_chua_xuat_dt.js` | DT/tuổi đơn chốt chưa xuất vs cột fact |
| `bench_api_timing.js` | Đo ms `filters` / `overview` / `pheu` (local DB) |

---

## Probe (API Pancake / FX / outlier)

Tiền tố `_probe_*`. Một số `.ps1` đọc thêm `D:\Cursor\Global\pancake\.env`.

| File | Việc |
|------|------|
| `_probe_funnel_sync.js` | Warehouse / funnel sync |
| `_probe_order_fields.ps1` | Field đơn POS |
| `_probe_status_history.ps1` | Lịch sử trạng thái |
| `_probe_success_record.ps1` | Thử `success_record` analytics |
| `_probe_fx*.js` / `_probe_usd*.js` | Tỷ giá / USD |
| `_probe_outlier.js` | Đơn outlier trên DB |

---

## Ops / draft / nạp dữ liệu

| File | Việc |
|------|------|
| `load_supabase.js` | Nạp CSV `output/` → Postgres; refresh dim/spunew/prune |
| `refresh_ton_xau.js` | Refresh phân khúc + snapshot tồn xấu (`--force`) |
| `prune_now.js` | Prune dim_spu inactive |
| `import_po.js` | Excel Danh sách PO → CSV → `load_supabase.js` |
| `export_sheet.js` | Xuất ra `output/google_sheet` |
| `clone_schema_draft.js` | Clone → `global_draft` |
| `drop_draft_schema.js` | Xóa schema draft |
| `ensure_snapshot_in_dim_draft.js` | Snapshot trong dim draft |
| `compare_ton_xau_main_vs_draft.js` | So tồn xấu main vs draft |
| `insight_friday.js` | Insight báo cáo thứ Sáu |
| `cleanup_global_schema.js` | DROP bảng/view thừa + prune batch `lan_tai` cũ + index hot path + `VACUUM FULL` |
| `_audit_global_schema.js` | Audit object schema vs code |
| `_audit_global_deps.js` | View def / phụ thuộc / đếm `lan_tai` |
| `_vacuum_full_facts.js` | Chỉ `VACUUM FULL` fact (khi đã prune tay) |

---

## Quy ước path trong script

1. Env: `path.join(__dirname, '..', 'be', '.env')` (PS1: `..\be\.env`).
2. `pg`: `path.join(__dirname, '..', 'be', 'node_modules', 'pg')` hoặc `require('pg')` (root `node_modules`).
3. Map CSV cùng folder: `path.join(__dirname, 'spu_new_map.csv')`.
4. Output nạp DB: `path.join(__dirname, '..', 'output')`.
5. Seed/ops ghi `global` → 1 dòng catalog ở README; thử qua `run_draft.js`.
6. Không commit secret.
