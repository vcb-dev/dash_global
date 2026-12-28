/**
 * Lý do hoàn / hủy của từng đơn, đã xếp loại (không giữ ghi chú gốc, tên hay số điện thoại khách).
 *   - Global: vận đơn ghi trong ghi chú đơn POS.
 *   - Việt Nam, Đồ da: lý do trên phiếu trả hàng Sapo, không có thì mã lý do hủy của đơn Sapo.
 * File do scripts/nap_ly_do_hoan.js ghi; đơn không có trong file thì hiện «Chưa ghi lý do».
 */
const fs = require('fs');
const path = require('path');

const GOC_BE = path.basename(path.dirname(__dirname)) === 'dist' ? path.join(__dirname, '..', '..') : path.join(__dirname, '..');
const FILE_LY_DO = path.join(GOC_BE, '.cache', 'ly_do_hoan_huy.json');
const CHUA_GHI = 'Chưa ghi lý do';

// Xét từ trên xuống, khớp loại nào trước thì lấy loại đó.
const LOAI = [
  ['Gửi nhầm / sai thỏa thuận', /gửi nhầm|không đúng thoả thuận|không đúng thỏa thuận/i],
  ['Hàng lỗi', /bị lỗi|lỗi chốt|bị hỏng|bị gãy|làm hỏng|rơi đá|bị dối dây|bị rối dây/i],
  ['Đổi size', /đổi size|sai số|đeo không vừa|bị rộng|bị chật/i],
  ['Không đặt đơn', /không đặt đơn|không đặt hàng|không đặt mua/i],
  ['Không liên lạc được', /không liên lạc|không nghe máy|không phản hồi|chặn tin nhắn|không nhắn đc/i],
  ['Đợi hàng lâu', /đợi lâu|đợi quá lâu|đợi hàng|chờ hàng|không đợi|không kịp|giao hàng chậm/i],
  ['Không nhận hàng', /(không|ko|k) (muốn )?nhận hàng|giao (ko|không) thành công/i],
  ['Khắc tên / chế tác không cọc', /không cọc|không hợp tác cọc/i],
  ['Trùng đơn / đặt lại đơn', /trùng đơn|đặt lại|gộp đơn|đặt nhầm/i],
  ['Đổi cách thanh toán', /thay đổi pttt|đổi phương thức thanh toán/i],
  ['Đổi sản phẩm khác', /muốn đổi (hàng|sản phẩm|cái)|đơn đổi hàng|đổi sản phẩm khác|đổi sp/i],
  ['Trả hàng, đổi nhu cầu', /trả hàng|thay đổi nhu cầu|thay đổi ý định|đổi ý|(không|ko) (muốn )?mua nữa/i],
];
const loaiTheoGhiChu = (note) => (LOAI.find(([, r]) => r.test(String(note || '').normalize('NFC'))) || [null])[0];

// Mã lý do của Sapo, dịch đúng nghĩa của mã. «other», «unknown» là không ghi.
const TRA = { size: 'Không vừa size', unwanted: 'Không còn nhu cầu', not_as_described: 'Khác mô tả', defective: 'Hàng lỗi', faulty: 'Hàng lỗi', wrong_item: 'Gửi sai / thiếu hàng' };
const HUY = { customer: 'Khách hủy', declined: 'Thanh toán bị từ chối', delivery: 'Vấn đề giao hàng', wrong_item: 'Sai sản phẩm', inventory: 'Hết hàng', fraud: 'Nghi gian lận' };
function loaiTraSapo(ma, ghiChu) {
  const s = String(ghiChu || '').normalize('NFC');
  if (/giao hàng thất bại/i.test(s)) return 'Giao không thành công';
  if (/wrong_size/i.test(s)) return TRA.size;
  if (/chất lượng kém/i.test(s)) return 'Chất lượng kém';
  return TRA[ma] || null;
}
const loaiHuySapo = (ma, note) => HUY[ma] || (/(chưa|không)\s+cọc/i.test(String(note || '').normalize('NFC')) ? 'Khách không cọc' : null);

let luu = { mtime: 0, kq: { global: {}, sapo: {} } };
function docLyDo() {
  try {
    const mtime = fs.statSync(FILE_LY_DO).mtimeMs;
    if (mtime !== luu.mtime) luu = { mtime, kq: JSON.parse(fs.readFileSync(FILE_LY_DO, 'utf8')) };
  } catch (e) {
    if (e.code !== 'ENOENT') console.warn('[ly-do-hoan] không đọc được file:', e.message);
  }
  return luu.kq;
}

/** Thêm ly_do [{ly_do, don}] nhiều trước, «Chưa ghi lý do» luôn cuối; bỏ danh sách đơn khỏi kết quả. */
function ghepLyDo(rows, laGlobal) {
  const theo = docLyDo()[laGlobal ? 'global' : 'sapo'] || {};
  return rows.map(({ ds_don: ds, ...r }) => {
    const dem = {};
    for (const x of ds || []) {
      const [k, pos] = String(x).split('|');
      const l = theo[k] || (pos === 'Do đổi hàng' ? 'Đổi sản phẩm khác' : pos) || CHUA_GHI;
      dem[l] = (dem[l] || 0) + 1;
    }
    return { ...r, ly_do: Object.entries(dem).map(([ly_do, don]) => ({ ly_do, don }))
      .sort((a, b) => (a.ly_do === CHUA_GHI) - (b.ly_do === CHUA_GHI) || b.don - a.don) };
  });
}

module.exports = { FILE_LY_DO, LOAI, loaiTheoGhiChu, loaiTraSapo, loaiHuySapo, ghepLyDo };
