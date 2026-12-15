# Cron sync trên Railway (tự kéo data Pancake + Sapo)

Mục tiêu: để Railway tự chạy sync theo lịch (gần real-time) thay vì chạy tay ở máy local.
Cách làm: một **service Cron riêng** dùng image `dash-global-sync`, tách khỏi service API
`dash-global-be` (để ETL nặng không ảnh hưởng/không làm tốn RAM 24/7 của API).

## Cơ chế

- `scripts/run_all.js` chạy lần lượt các script kéo data rồi **tự thoát**.
- `Dockerfile.sync` đóng gói `scripts/` + `be/node_modules` thành image `dash-global-sync`.
- Workflow `.github/workflows/deploy-sync.yml` build + push image khi push `main` chạm `scripts/**`.
- Railway chạy container này theo **Cron Schedule**; xong là dừng → chỉ tính tiền lúc chạy.

## Các bước thiết lập (làm 1 lần)

### 1. Để CI build image
Push nhánh `main` (các file này đã nằm trong repo). GitHub Actions `Deploy Sync image`
sẽ build và push `vcbdev/dash-global-sync:latest` lên Docker Hub.
Secrets `DOCKER_USERNAME`, `DOCKER_TOKEN` tái dùng của workflow BE (đã có sẵn).

### 2. Tạo service Cron trên Railway
Trong **cùng project** với `dash-global-be`:

1. **New → Deploy from Docker Image** → nhập `vcbdev/dash-global-sync:latest`.
2. Đặt tên service, ví dụ `dash-global-sync`.
3. **Settings → Deploy → Start Command**: để trống (image đã có `CMD node scripts/run_all.js`),
   hoặc ghi rõ `node scripts/run_all.js`.
4. **Settings → Cron Schedule**: nhập biểu thức cron. Ví dụ:
   - Mỗi 30 phút: `*/30 * * * *`
   - Mỗi 15 phút: `*/15 * * * *`
   - Mỗi giờ: `0 * * * *`
5. **Settings → Networking**: KHÔNG cần public domain (job nền, không nhận HTTP).

> Railway Cron: đến giờ mới khởi động container, chạy xong `run_all.js` thoát là dừng.
> Nếu lần trước chưa xong, Railway **bỏ qua** lần kế → đặt chu kỳ ≥ thời gian 1 lần sync.

### 3. Thêm biến môi trường cho service Cron
**Variables** của service `dash-global-sync` — tự nhập (đây là secret, không commit):

| Biến | Ý nghĩa |
|------|---------|
| `SUPABASE_DB_URL` | chuỗi kết nối Postgres (dùng URL session pooler `:5432`) |
| `PANCAKE_API_KEY` | API key Pancake POS (global) |
| `PANCAKE_SHOP_ID` | shop id Pancake |
| `SAPO_STORE_URL` | URL store Sapo (vietnam) |
| `SAPO_API_KEY` | API key Sapo |
| `SAPO_API_SECRET` | API secret Sapo |
| `FX_USD`, `FX_JPY`, `FX_THB` | tỷ giá quy đổi kho Thái/Nhật |
| `DB_SCHEMA` | (tùy chọn) `global` — mặc định đã là global |
| `SYNC_LOOKBACK_DAYS` | (tùy chọn) số ngày cuốn chiếu, mặc định `7` |

Lấy đúng giá trị từ `.env` máy local của bạn.

### 4. Chạy thử
- **Deploy** service một lần để kiểm tra (hoặc đợi tới mốc cron).
- Xem **Logs**: phải thấy `[sync] bắt đầu …`, từng bước `✓`, kết thúc `[sync] XONG`.
- Mở dashboard kiểm tra số liệu đã cập nhật (`max(ngay)` mới).

## Khi đổi lịch / danh sách script
- **Đổi chu kỳ**: sửa Cron Schedule trong Railway (không cần build lại).
- **Đổi danh sách/thứ tự script**: sửa mảng `STEPS` trong `scripts/run_all.js`, push `main`
  → CI build image mới → **Redeploy** service Cron để kéo image `:latest` mới.
- **Đổi độ sâu kéo lại**: chỉnh `SYNC_LOOKBACK_DAYS`.

## Lưu ý
- Đây là **gần real-time** (theo chu kỳ cron), không phải tức thì. Tức thì cần webhook
  từ Pancake/Sapo — là hạng mục riêng, lớn hơn.
- `fact_gold_price` (giá vàng) hiện **không** có trong luồng sync này (chưa có nguồn API).
- Thứ tự trong `STEPS` đang theo suy luận từ header script — **đối chiếu lại với routine
  sync tay** của bạn trước khi bật cron đều.
