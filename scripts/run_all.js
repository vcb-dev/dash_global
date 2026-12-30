#!/usr/bin/env node
/**
 * Orchestrator cho cron sync trên Railway.
 * Chạy lần lượt các script kéo dữ liệu Pancake (global) + Sapo (vietnam) rồi
 * THOÁT (để Railway Cron kết thúc run, không tính tiền thừa).
 *
 * Cửa sổ ngày cuốn chiếu: [hôm nay - SYNC_LOOKBACK_DAYS ; hôm nay] theo giờ VN.
 * Chỉnh qua env SYNC_LOOKBACK_DAYS (mặc định 7).
 *
 * >>> QUAN TRỌNG: kiểm tra mảng STEPS bên dưới cho khớp đúng routine sync tay
 *     của bạn (thứ tự + danh sách script). Thêm/bớt dòng là đủ. <<<
 *
 * Env cần có trên service Railway:
 *   SUPABASE_DB_URL, PANCAKE_API_KEY, PANCAKE_SHOP_ID,
 *   SAPO_STORE_URL, SAPO_API_KEY, SAPO_API_SECRET, FX_USD, FX_JPY, FX_THB
 *   (tùy chọn) DB_SCHEMA=global, SYNC_LOOKBACK_DAYS=7, SYNC_END_OFFSET_DAYS=0
 */
const { spawnSync } = require('child_process');
const path = require('path');

const LOOKBACK = Math.max(0, Number(process.env.SYNC_LOOKBACK_DAYS || 7));
// Lùi mốc CUỐI cửa sổ: 0 = kéo tới hôm nay; 1 = kéo tới hôm qua (ngày đã đóng,
// dữ liệu đủ). Ví dụ chạy 12h ngày 17/12 với offset=1 -> TO = 16/12.
const END_OFFSET = Math.max(0, Number(process.env.SYNC_END_OFFSET_DAYS || 0));

function vnToday() {
  return new Date()
    .toLocaleString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' })
    .slice(0, 10);
}
function shiftYmd(ymd, days) {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

const TO = shiftYmd(vnToday(), -END_OFFSET);
const FROM = shiftYmd(TO, -LOOKBACK);

// args: [] = script tự xác định khoảng (snapshot hôm nay); [FROM, TO] = truyền cửa sổ ngày.
const STEPS = [
  // ---- Đảm bảo index tốc độ (idempotent, no-op nếu đã có) ----
  { file: 'add_perf_indexes.js', args: [] },
  // ---- GLOBAL (Pancake POS) ----
  { file: 'sync_dt_ton.js', args: [FROM, TO] },
  { file: 'sync_global_co_the_ban.js', args: [] }, // «Có thể bán» POS — chỉ có số lúc chạy, lưu mỗi ngày 1 bản
  { file: 'sync_orders_funnel.js', args: [FROM, TO] },
  { file: 'them_dim_spu_global_thieu.js', args: [FROM, TO, '--ghi'] }, // mã mới có bán nhưng chưa có danh mục → thêm, tránh hụt DT trang Sản phẩm
  // ---- VIETNAM (Sapo) ----
  { file: 'sync_sapo_products.js', args: [] }, // danh mục SP/biến thể mới (SKU, giá) — trước tồn + giá vốn
  { file: 'sync_sapo_orders_funnel.js', args: [FROM, TO] }, // refresh matview đơn (mặc định)
  { file: 'sync_sapo_inventory_levels.js', args: [] }, // snapshot tồn hôm nay + refresh matview tồn
  { file: 'sync_sapo_inventory_cost.js', args: [] }, // giá vốn
  { file: 'sync_sapo_stock_moves.js', args: [] }, // phiếu nhập/chuyển/trả NCC/khách trả
  { file: 'refresh_vietnam_ton.js', args: [] }, // refresh lại tồn + dim_spu sau giá vốn / phiếu kho
  { file: 'sync_vn_hoan_huy_dates.js', args: [FROM, TO] }, // ngày hoàn/hủy + refresh mv_fact_don_hang
  // ---- CUỐI: refresh matview DT sạch theo đơn (phải chạy sau khi đơn đã nạp) ----
  { file: 'refresh_dt_clean.js', args: [] }, // REFRESH+ANALYZE mv_order_dt_clean (global+vietnam)
  { file: 'kiem_tra_don_doi.js', args: [] }, // chỉ đọc: đơn đổi hàng không bị tính 2 lần, liệt kê đơn cần hỏi sale
  { file: 'refresh_do_da.js', args: [] }, // thị trường Đồ da: làm mới từ dữ liệu Việt Nam vừa nạp
  { file: 'nap_tien_coc.js', args: [] }, // tiền cọc của đơn đã trả hết hàng về kho (sau refresh_do_da)
  { file: 'nap_don_doi_global.js', args: [] }, // Global: đơn đổi hàng → DT chốt, xuất chỉ tính 1 đơn; đơn đến từ page nào → trang Đơn vị kinh doanh
  { file: 'nap_ly_do_hoan.js', args: [] }, // lý do hoàn / hủy từng đơn → 2 bảng hoàn, hủy ở Phân tích doanh thu
  { file: 'nap_don_tra.js', args: [] }, // đơn khách có trả hàng (kể cả đơn sàn) → không tính vào DT thành công
  { file: 'nap_khach_vung.js', args: [] }, // tỉnh, giới tính khách theo mã đơn → 2 bảng khách ở Chi tiết doanh thu
  { file: 'day_tep_len_db.js', args: [] }, // đẩy 6 file vừa nạp lên bảng global.dash_tep cho web thật đọc
  { file: 'chot_ky_ton_xau.js', args: [] }, // chốt tồn xấu kỳ đầu/giữa/cuối tháng còn thiếu (global+vietnam+do_da)
];

function main() {
  const t0all = Date.now();
  console.log(`[sync] bắt đầu — cửa sổ ${FROM} → ${TO} (lookback ${LOOKBACK} ngày, ${STEPS.length} bước)`);
  const failures = [];
  for (const step of STEPS) {
    const label = [step.file, ...step.args].join(' ');
    const t0 = Date.now();
    console.log(`\n[sync] ▶ ${label}`);
    const r = spawnSync('node', [path.join(__dirname, step.file), ...step.args], {
      stdio: 'inherit',
      env: process.env,
    });
    const sec = ((Date.now() - t0) / 1000).toFixed(1);
    if (r.status === 0) {
      console.log(`[sync] ✓ ${step.file} (${sec}s)`);
    } else {
      console.error(
        `[sync] ✗ ${step.file} (${sec}s) exit=${r.status}${r.error ? ' ' + r.error.message : ''}`
      );
      failures.push(step.file);
    }
  }
  const totalSec = ((Date.now() - t0all) / 1000).toFixed(1);
  if (failures.length) {
    console.error(`\n[sync] XONG (${totalSec}s) với ${failures.length} lỗi: ${failures.join(', ')}`);
    process.exit(1);
  }
  console.log(`\n[sync] XONG (${totalSec}s) — tất cả bước thành công.`);
  process.exit(0);
}

main();
