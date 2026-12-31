/**
 * Kênh / page → đơn vị kinh doanh. Hai nguồn, xét theo thứ tự:
 *   1. kenhDonViCrm.js: sheet phân kênh của CRM (chỉ có Facebook, Instagram).
 *   2. kenhDonVi.js: tab «DANH SÁCH KÊNH THEO TEAM» của file Báo cáo doanh số chốt VCB, cho kênh nguồn 1 không có.
 *
 * - File đó có thông tin khách nên không mở công khai; danh sách kênh được chép ra kenhDonVi.js (bản 25/12/2026).
 *   Sheet đổi thì chép lại file này.
 * - Khớp theo thứ tự: ID page đã xác nhận → tên y hệt (không phân biệt hoa thường) → tên bỏ gạch / chấm / dấu cách thừa.
 *   Vẫn ra hai đơn vị thì không gán.
 */
const KENH_CRM = require('./kenhDonViCrm');
const KENH = require('./kenhDonVi');

// Thứ tự = thứ tự hiện trên trang Việt Nam.
const DON_VI_VN = [
  { dv: 'ĐVKD 0', ten: 'Ngọc Trai Đen' },
  { dv: 'ĐVKD 1', ten: 'Hồng Ngọc' },
  { dv: 'ĐVKD 2', ten: 'Ngọc Lục Bảo' },
  { dv: 'ĐVKD 3', ten: 'Hải Lam Ngọc' },
  { dv: 'ĐVKD 6', ten: 'Thạch Anh Vàng' },
  { dv: 'Thảo Nguyên', ten: '' },
  { dv: 'TMĐT', ten: '' },
  { dv: 'Cửa hàng', ten: '' },
  { dv: 'Website', ten: '' },
];
const DV_THAI = 'ĐVKD 9';
const DV_NHAT = 'ĐVKD 10';
const DV_MY = 'Team Mỹ';
const DV_DO_DA = 'ĐVKD 5'; // Vân Phong Các: không theo dõi trên dash
const TEN_GOC = {
  'Thương mại điện tử': 'TMĐT',
  'Dịch vụ khách hàng': 'DVKH',
  'Cửa hàng': 'Cửa hàng',
  'Website VN': 'Website',
  'ĐVKD - Team Mỹ': DV_MY,
  'HuyK Mỹ': DV_MY,
  'ĐVKD Ngọc Trai Đen': 'ĐVKD 0',
  'Thảo Nguyên': 'Thảo Nguyên',
  'Tây Ban Nha': 'Tây Ban Nha',
};
const maDonVi = (s) => TEN_GOC[s] || (s.match(/^ĐVKD \d+/) || [null])[0];

// Đơn không có tag page: kênh Sapo → đơn vị. Đã đối chiếu với cột đơn vị trên từng đơn của sheet (12/2026).
// Zalo và Zalo OA theo hai dòng «Zalo HuyK Viễn Chí Bảo…» (Website) và «Zalo OA - HuyK…» (ĐVKD 3).
// Facebook, Admin, Instagram không ghi page: theo đơn vị sheet đã ghi (1–22/12/2026; vài đơn Facebook là của ĐVKD 2, khoảng 1 triệu).
const KENH_SAPO = {
  tiktokshop: 'TMĐT',
  shopee: 'TMĐT',
  pos: 'Cửa hàng',
  web: 'Website',
  'bao-hanh': 'DVKH',
  zalo: 'Website',
  'zalo-oa': 'ĐVKD 3',
  facebook: 'Cửa hàng',
  admin: 'Cửa hàng',
  instagram: 'ĐVKD 1',
};

// Page có tên nằm ở nhiều đơn vị trong danh sách; đơn vị lấy từ các đơn đã ghi trên sheet của đúng page đó.
const PAGE_ID = {
  1010405292165770: 'ĐVKD 1', // HuyK - Chế Tác Trang Sức
  690421720814987: 'ĐVKD 3', // HuyK Jeweler
  504308156109831: 'ĐVKD 2', // HuyK Jewelry
  817295311471843: 'ĐVKD 6', // Huyk - Mê Chế Tác
};

const y = (s) => String(s || '').normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();
const gon = (s) => y(s).replace(/[\s_\-.·]+/g, ' ').trim();

function docKenh(csv) {
  const theoTen = new Map();
  const theoTenGon = new Map();
  for (const dong of csv.trim().split(/\r?\n/).slice(1)) {
    const [, kenh, donVi] = dong.split(',');
    const dv = donVi && maDonVi(donVi.trim());
    if (!kenh || !dv) continue;
    for (const [m, k] of [[theoTen, y(kenh)], [theoTenGon, gon(kenh)]]) {
      if (!m.has(k)) m.set(k, new Set());
      m.get(k).add(dv);
    }
  }
  return { theoTen, theoTenGon };
}
const NGUON = [docKenh(KENH_CRM), docKenh(KENH)];
const soKenh = new Set(NGUON.flatMap((n) => [...n.theoTen.keys()])).size;

/** Các đơn vị có thể của một kênh: 1 = gán được, 0 = chưa có trong sheet, từ 2 = trùng tên. */
function dvKenh(id, ten) {
  const chot = PAGE_ID[String(id || '')];
  if (chot) return [chot];
  // Tên y hệt ở cả hai nguồn trước, tên gần giống sau: «HuyK Mê Chế Tác» và «HuyK - Mê Chế Tác» là hai đơn vị khác nhau.
  for (const n of NGUON) {
    const dung = n.theoTen.get(y(ten));
    if (dung?.size === 1) return [...dung];
  }
  for (const n of NGUON) {
    const gan = n.theoTenGon.get(gon(ten));
    if (gan) return [...gan];
  }
  return [];
}

/** Tên kênh để dò trong danh sách: API traffic ghi tài khoản Instagram là «@tên», danh sách ghi không có @. */
const tenKenh = (c) => (c.platform === 'instagram' ? String(c.channel || '').replace(/^@/, '') : c.channel);

/** Đơn Sapo → { dv: [đơn vị], page, coTagPage }. Tag: page_<tên>, page_id_<ID>, tiktok_business_<tên>. */
function dvDon(tags, kenhSapo) {
  const id = [];
  const ten = [];
  let coTagPage = false;
  for (const t of tags) {
    let m = t.match(/^page_id_(\d+)$/);
    if (m) id.push(m[1]);
    else if ((m = t.match(/^(?:page|tiktok_business)_(?!id_)(.+)$/))) ten.push(m[1].trim());
    if (/^(page|tiktok_business)_/.test(t)) coTagPage = true;
  }
  const page = ten[0] || null;
  if (!coTagPage) return { dv: KENH_SAPO[kenhSapo] ? [KENH_SAPO[kenhSapo]] : [], page, coTagPage };
  const chot = id.map((x) => PAGE_ID[x]).filter(Boolean);
  const dv = chot.length ? chot : ten.flatMap((x) => dvKenh(null, x));
  return { dv: [...new Set(dv)], page, coTagPage };
}

module.exports = { DON_VI_VN, DV_THAI, DV_NHAT, DV_MY, DV_DO_DA, soKenh, dvKenh, tenKenh, dvDon, gon };
