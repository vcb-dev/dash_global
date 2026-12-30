/**
 * Mã win, lùi từ ngày cuối kỳ lọc (không theo ngày đầu kỳ). Dùng chung cho trang Việt Nam (dvkd.js) và Global (dvkdGlobal.js).
 * - Win traffic: video đăng trong 3 ngày có tổng trên 10.000 view, tính mọi page kể cả page của thị trường kia và page chưa gán đơn vị.
 *   API chỉ có view cộng dồn đến lần quét gần nhất nên xem ngày đã qua lâu thì view lớn hơn view của riêng 3 ngày đó.
 * - Win bán: trên 20 sản phẩm trong 7 ngày ở thị trường đang xem, trừ đơn hủy / hoàn, bỏ hộp, dịch vụ, mã trung gian.
 * Trả từng dòng theo đơn vị để trang tự cộng lại khi chọn một đơn vị.
 */
const { loadTraffic } = require('./traffic');
const { chuanHoaTraffic } = require('./maTraffic');
const { dvKenh } = require('./donVi');

const MUC_VIEW = 10_000;
const MUC_BAN = 20;
const luiNgay = (ymd, n) => new Date(Date.parse(`${ymd}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
const mocWin = (moc) => ({ den: moc, view_tu: luiNgay(moc, 2), ban_tu: luiNgay(moc, 6) });

const datMuc = (ds, k, muc) => {
  const m = new Map();
  for (const r of ds) m.set(r.spu_key, (m.get(r.spu_key) || 0) + r[k]);
  return [...m].filter(([, v]) => v > muc).map(([ma]) => ma);
};

/** `loadBan(từ, đến)` trả [{ spu_key, ten, dv, sl }]; `dvXem`: chỉ tính page của các đơn vị này (khi đang lọc kho). */
async function maWin(moc, loadBan, dvXem = null) {
  const g = mocWin(moc);
  const [{ traffic: t }, ban] = await Promise.all([loadTraffic(g.view_tu, moc).then(chuanHoaTraffic), loadBan(g.ban_tu, moc)]);
  const view = [];
  for (const s of t.ok ? t.data : []) {
    for (const c of s.channels || []) {
      const ds = dvKenh(c.channel_id, c.channel);
      const dv = ds.length === 1 ? ds[0] : '';
      if (dvXem && !dvXem.has(dv)) continue;
      view.push({ spu_key: s.spu, ten: s.name || '', dv, page: c.channel || '', video: Number(c.videos) || 0, view: Number(c.views) || 0 });
    }
  }
  const ma = new Set([...datMuc(view, 'view', MUC_VIEW), ...datMuc(ban, 'sl', MUC_BAN)]);
  const giu = (r) => ma.has(r.spu_key);
  return { ...g, muc_view: MUC_VIEW, muc_ban: MUC_BAN, view_ok: t.ok, ma: [...ma], view: view.filter(giu), ban: ban.filter(giu) };
}

/** Chỉ giữ mã qua bộ lọc phân khúc, phân nhóm, mã… */
const locWin = (w, quaLoc) => ({ ...w, ma: w.ma.filter(quaLoc), view: w.view.filter((r) => quaLoc(r.spu_key)), ban: w.ban.filter((r) => quaLoc(r.spu_key)) });

module.exports = { maWin, locWin };
