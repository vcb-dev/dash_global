/**
 * Mã gắn ở video → mã SPU trong dim_spu (dùng chung cho trang Đơn vị kinh doanh và scripts/nap_traffic.js).
 *
 * - khop:     mã có sẵn trong danh mục Việt Nam hoặc Global.
 * - tien_to:  quy định cũ thêm một chữ M / G / N phía trước (MB0083 → B0083). Chỉ bỏ khi mã gốc không có trong
 *             danh mục còn mã đã bỏ thì có, nên mã thật bắt đầu bằng M, G, N không bị cắt nhầm.
 * - cho_gan:  mã test (T10031…) và mã đồ da (TET, TEB, TX). Chưa có SPU: giữ nguyên, khi có SPU thì gắn sau.
 * - canh_bao: còn lại, không có trong danh mục → hiện ở bảng đỏ.
 * Dò cả hai danh mục: Global đăng video mã mới để thử trước khi nhập kho (L0066) vẫn được tính.
 */
const { dbQuery } = require('./db');
const { dvKenh, DV_THAI, DV_NHAT, DV_MY, DV_DO_DA } = require('./donVi');

const TTL_MS = 10 * 60 * 1000;
const MA_CHO_GAN = /^(T\d{5}|TE[TB]\d+|TX\d+)$/;
const MA_DO_DA = /^(TE[TB]\d+|TX\d+)$/; // Vân Phong Các: không hiện trên dash
const chuan = (ma) => String(ma || '').trim().toUpperCase();
let nho = null; // { at, dim }

async function loadDim() {
  if (nho && Date.now() - nho.at < TTL_MS) return nho.dim;
  const r = await dbQuery('SELECT spu_key FROM vietnam.dim_spu UNION SELECT spu_key FROM global.dim_spu');
  nho = { at: Date.now(), dim: new Set(r.rows.map((x) => chuan(x.spu_key))) };
  return nho.dim;
}

/** Mã gần giống khi gõ thừa / thiếu số 0 hoặc thừa chữ khác M, G, N ở đầu — chỉ để gợi ý, không tự gộp. */
function goiY(ma, dim) {
  const m = ma.match(/^([A-Z]+)(\d+)$/);
  if (!m) return null;
  const so = m[2];
  const thu = [so.replace(/0$/, ''), so.replace(/^0/, ''), `0${so}`].map((x) => m[1] + x);
  for (let n = 1; n < m[1].length; n++) thu.push(ma.slice(n));
  return thu.find((x) => x !== ma && dim.has(x)) || null;
}

function phanLoaiMa(goc, dim) {
  const ma = chuan(goc);
  if (dim.has(ma)) return { ma_video: ma, spu_key: ma, loai: 'khop' };
  // Có mã thừa hai chữ: MGB0002 → B0002, MNN0002 → N0002.
  for (const n of [1, 2]) {
    if (/^[MGN]+$/.test(ma.slice(0, n)) && dim.has(ma.slice(n))) return { ma_video: ma, spu_key: ma.slice(n), loai: 'tien_to' };
  }
  if (MA_CHO_GAN.test(ma)) return { ma_video: ma, spu_key: null, loai: 'cho_gan' };
  return { ma_video: ma, spu_key: null, loai: 'canh_bao', goi_y: goiY(ma, dim) };
}

/** Đổi mã trong dữ liệu API sang mã SPU; tách riêng các mã cần cảnh báo. */
async function chuanHoaTraffic(t) {
  if (!t.ok) return { traffic: t, canhBao: [] };
  const dim = await loadDim();
  const data = [];
  const canhBao = [];
  for (const s of t.data) {
    const p = phanLoaiMa(s.spu, dim);
    if (!p.ma_video || MA_DO_DA.test(p.ma_video)) continue;
    if (p.loai === 'canh_bao') canhBao.push({ ...s, spu: p.ma_video, goi_y: p.goi_y });
    else data.push({ ...s, spu: p.spu_key || p.ma_video, name: p.loai === 'cho_gan' ? 'Mã test, chờ gắn SPU' : s.name });
  }
  return { traffic: { ...t, data }, canhBao };
}

const DV_GLOBAL = [DV_THAI, DV_NHAT, DV_MY];
const CHU_NHAT_THAI = /[\u3040-\u30ff\u4e00-\u9fff\u0e00-\u0e7f]/;

/** Dòng cho bảng đỏ, theo từng page. Page chưa rõ bên nào thì hiện ở cả hai thị trường. */
function dongCanhBao(canhBao, thiTruong) {
  const rows = [];
  for (const s of canhBao) {
    for (const c of s.channels || []) {
      const ds = dvKenh(c.channel_id, c.channel);
      if (ds.includes(DV_DO_DA)) continue;
      const ben = new Set(ds.map((d) => (DV_GLOBAL.includes(d) ? 'global' : 'vietnam')));
      if (!ds.length && CHU_NHAT_THAI.test(c.channel || '')) ben.add('global');
      if (ben.size === 1 && !ben.has(thiTruong)) continue;
      rows.push({
        ma: s.spu,
        goi_y: s.goi_y || null,
        dv: ds.join(' / '),
        page: c.channel,
        video: Number(c.videos) || 0,
        view: Number(c.views) || 0,
      });
    }
  }
  return rows.sort((a, b) => b.view - a.view);
}

/** Kênh đã đăng video của một mã, để bấm vào cột Team đăng xem chi tiết. */
function themKenh(ds, c) {
  const id = String(c.channel_id);
  let x = ds.find((k) => k.id === id);
  if (!x) ds.push((x = { id, ten: c.channel || id, video: 0, view: 0 }));
  x.video += Number(c.videos) || 0;
  x.view += Number(c.views) || 0;
}

module.exports = { themKenh, loadDim, phanLoaiMa, chuanHoaTraffic, dongCanhBao, CHU_NHAT_THAI };
