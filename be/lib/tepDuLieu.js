/**
 * 7 file dữ liệu phụ (phiếu trả, tiền cọc, đơn đổi Global, page của đơn Global, lý do hoàn / hủy, khu vực và giới tính khách, tỷ giá theo ngày) do các script ghi ở máy nạp dữ liệu.
 * Web thật không có các file đó nên đọc bản trong bảng global.dash_tep (scripts/day_tep_len_db.js đẩy lên) rồi ghi vào be/.cache.
 * File ở máy mới hơn bản trong bảng thì giữ nguyên. Ở đây chỉ ĐỌC database.
 */
const fs = require('fs');
const path = require('path');

const GOC_BE = path.basename(path.dirname(__dirname)) === 'dist' ? path.join(__dirname, '..', '..') : path.join(__dirname, '..');
const THU_MUC = path.join(GOC_BE, '.cache');
const TEP = ['don_tra', 'tien_coc', 'don_doi_global', 'page_don_global', 'ly_do_hoan_huy', 'khach_vung', 'ty_gia_global'];
const TTL = 5 * 60 * 1000;
const TTL_LOI = 20 * 1000;

const duongDan = (ten) => path.join(THU_MUC, `${ten}.json`);

/** Thời điểm nạp ghi trong file, chưa có file hoặc file hỏng thì 0. */
function lucTrongMay(ten) {
  try {
    return Date.parse(JSON.parse(fs.readFileSync(duongDan(ten), 'utf8')).luc) || 0;
  } catch {
    return 0;
  }
}

let han = 0;
let dangChay = null;

async function tai(q) {
  const cu = TEP.map(lucTrongMay);
  const ds = await q(
    `SELECT d.ten, d.noi_dung::text AS noi_dung FROM global.dash_tep d
     JOIN unnest($1::text[], $2::float8[]) AS m(ten, luc) ON m.ten = d.ten
     WHERE extract(epoch FROM d.luc) * 1000 > m.luc + 1`, [TEP, cu]);
  fs.mkdirSync(THU_MUC, { recursive: true });
  for (const x of ds) {
    const tam = `${duongDan(x.ten)}.${process.pid}.tmp`;
    fs.writeFileSync(tam, x.noi_dung);
    fs.renameSync(tam, duongDan(x.ten));
  }
  if (ds.length) console.log(`[tep-du-lieu] cập nhật ${ds.map((x) => x.ten).join(', ')}`);
}

/** Gọi trước mỗi câu truy vấn; 5 phút mới xem lại bảng một lần. Lỗi thì dùng file đang có và thử lại sớm. */
function capNhat(q) {
  if (Date.now() < han) return null;
  if (!dangChay) {
    dangChay = tai(q)
      .then(() => { han = Date.now() + TTL; })
      .catch((e) => {
        han = Date.now() + TTL_LOI;
        console.warn('[tep-du-lieu] không đọc được bảng global.dash_tep:', e.message);
      })
      .finally(() => { dangChay = null; });
  }
  return dangChay;
}

module.exports = { capNhat, TEP, duongDan };
