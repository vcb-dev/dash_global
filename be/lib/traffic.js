/**
 * Traffic video theo SPU × kênh — API spu-stats (chỉ đọc).
 *
 * - Lọc theo NGÀY ĐĂNG video; view / like / comment là số cộng dồn từ lúc đăng đến lần quét gần nhất,
 *   không phải số phát sinh riêng trong khoảng lọc.
 * - Một video gắn nhiều mã được tính cho từng mã.
 * - Cần SPU_STATS_URL, SPU_STATS_KEY trong env. Thiếu hoặc API lỗi → trả { ok: false }, trang vẫn chạy.
 */
const TTL_MS = 10 * 60 * 1000;
const TIMEOUT_MS = 8000;
const cache = new Map(); // from|to → { at, data }

async function loadTraffic(from, to) {
  const url = process.env.SPU_STATS_URL;
  const key = process.env.SPU_STATS_KEY;
  if (!url || !key) return { ok: false, loi: 'Chưa cài khóa API traffic', data: [] };
  const ck = `${from}|${to}`;
  const cu = cache.get(ck);
  if (cu && Date.now() - cu.at < TTL_MS) return cu.data;
  try {
    const res = await fetch(`${url}?since=${from}&until=${to}`, {
      headers: { 'x-api-key': key },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const j = await res.json();
    if (!Array.isArray(j?.data)) throw new Error('sai cấu trúc');
    const data = { ok: true, quet_luc: j.scanned_at || null, data: j.data };
    if (cache.size > 50) cache.clear();
    cache.set(ck, { at: Date.now(), data });
    return data;
  } catch (e) {
    console.error('[traffic]', e.message || e);
    return cu ? cu.data : { ok: false, loi: 'Chưa lấy được số traffic', data: [] };
  }
}

module.exports = { loadTraffic };
