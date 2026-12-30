/**
 * Khách mua theo khu vực và giới tính (2 bảng đầu trang Chi tiết doanh thu).
 * Tỉnh, giới tính theo mã đơn nằm trong be/.cache/khach_vung.json do scripts/nap_khach_vung.js ghi; không có tên hay số điện thoại khách.
 */
const fs = require('fs');
const { duongDan } = require('./tepDuLieu');

const CHUA_CO = 'Chưa có tỉnh';
const CHUA_GHI = 'Chưa ghi';
/** Dưới mức này thì không hiện bảng giới tính (Nhật, Mỹ gần như không ghi). */
const GIOI_TINH_TU = 0.1;

let luu = { mtime: 0, kq: null };
function doc() {
  try {
    const f = duongDan('khach_vung');
    const mtime = fs.statSync(f).mtimeMs;
    if (mtime !== luu.mtime) luu = { mtime, kq: JSON.parse(fs.readFileSync(f, 'utf8')) };
  } catch (e) {
    if (e.code !== 'ENOENT') console.warn('[khach-vung] không đọc được file:', e.message);
  }
  return luu.kq;
}

/** rows: [{ma, don, dt}] từng đơn → {khu_vuc, gioi_tinh}; tỷ lệ tính trên các đơn có ghi, dòng thiếu để cuối. */
function ghepKhachVung(rows, laGlobal) {
  const f = doc();
  if (!f) return null;
  const theo = f[laGlobal ? 'global' : 'sapo'] || {};
  const vung = new Map();
  const gt = new Map();
  let coDon = 0;
  const cong = (m, k, r) => {
    const x = m.get(k) || { ten: k, don: 0, dt: 0 };
    x.don += r.don;
    x.dt += r.dt;
    m.set(k, x);
  };
  for (const r of rows) {
    const v = theo[r.ma];
    if (v !== undefined) coDon++;
    const [, so, g] = /^(\d*)([FM]?)$/.exec(v || '') || [];
    cong(vung, so ? f.tinh[so] : CHUA_CO, r);
    cong(gt, g === 'F' ? 'Nữ' : g === 'M' ? 'Nam' : CHUA_GHI, r);
  }
  if (!coDon) return null;
  const xep = (m, thieu) => {
    const ds = [...m.values()].sort((a, b) => (a.ten === thieu) - (b.ten === thieu) || b.don - a.don || b.dt - a.dt);
    const tong = ds.reduce((s, x) => s + (x.ten === thieu ? 0 : x.don), 0);
    return ds.map((x) => ({ ...x, ty_le: x.ten === thieu || !tong ? null : x.don / tong }));
  };
  const gioiTinh = xep(gt, CHUA_GHI);
  const tongDon = gioiTinh.reduce((s, x) => s + x.don, 0);
  const coGhi = gioiTinh.reduce((s, x) => s + (x.ty_le == null ? 0 : x.don), 0);
  return { khu_vuc: xep(vung, CHUA_CO), gioi_tinh: tongDon && coGhi / tongDon >= GIOI_TINH_TU ? gioiTinh : [] };
}

module.exports = { ghepKhachVung };
