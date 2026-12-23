/**
 * Nhận mã đang nằm sai nhóm (chủng loại): dash xếp nhóm theo chữ cái đầu của mã,
 * hàm này so với tên gọi + danh mục trên Sapo/POS. Chỉ để liệt kê, KHÔNG đổi nhóm hay cách tính.
 */
const KHAC = 'Các sản phẩm khác';
const TEN = [
  [KHAC, /^(thỏi|tượng|tranh|mô hình) /],
  ['Mặt dây', /^m[ặạ]t |m[ặạ]t (d[âa]y|chuy[ềe]n|ph[ậa]t|l[ắa]c)/],
  ['Dây chuyền', /d[âa]y chu?y[ềe]n|v[òo]ng c[ổo]/],
  ['Bông tai', /b[ôo]ng tai|khuy[êe]n tai|hoa tai/],
  ['Chốt bông tai', /ch[ốo]t (xo[ắa]n |v[ặa]n )?b[ôo]ng tai/],
  ['Kiềng', /ki[ềe]ng/],
  ['Lắc tay', /l[ắa]c (tay|ch[âa]n|li[êe]n|[đd][ôo]i|b[ạa]c)|v[òo]ng (tay|ch[âa]n)/],
  ['Vòng', /v[òo]ng (d[âa]u|tr[ầa]m)/],
  ['Nhẫn', /nh[ẫâ]n /],
  ['Charm', /charm /],
  ['Đá quý', /(vi[êe]n |c[ặa]p )?([đd]á |moissanite|kim c[ưu][ơo]ng |ruby|sapphire|garnet|topaz|tourmaline|th[ạa]ch anh)/],
];
const POS = [
  [/^mặt/, 'Mặt dây'],
  [/^nhẫn/, 'Nhẫn'],
  [/^bông tai/, 'Bông tai'],
  [/^dây chuyền/, 'Dây chuyền'],
  [/^lắc/, 'Lắc tay'],
  [/^vòng/, 'Vòng'],
  [/^kiềng/, 'Kiềng'],
  [/^charm da/, KHAC],
  [/^charm/, 'Charm'],
  [/^đá quý/, 'Đá quý'],
  [/^(khác|vật phẩm|túi|ví|thắt lưng|dây đồng hồ|bao |balo|spa)/, KHAC],
];
/** Hộp, nước rửa, khăn lau, dịch vụ, vật tư: đã lọc khỏi dash hoặc không phải hàng bán → không liệt kê. */
const BO_TEN = /^h[ộo]p([\s]|$)|kh[ăa]n\s*lau|n[ưu][ớo]c\s*r[ửu]a|gi[ấa]y đ[ảa]m b[ảa]o|b[ộo]\s*đo\s*ni|đánh sáng|^n[úu]t |đôi n[úu]t/;
const BO_POS = /^(công cụ dụng cụ|dịch vụ gia tăng|nguyên phụ liệu)/;

function nhomTheoTen(ten) {
  let s = ` ${String(ten || '')} `.normalize('NFC').toLowerCase();
  s = `${s.replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim()} `;
  let hit = null;
  for (const [nhom, re] of TEN) {
    const m = s.match(re);
    if (m && (!hit || m.index < hit.i)) hit = { nhom, i: m.index };
  }
  // Đá quý chỉ tính khi tên BẮT ĐẦU bằng đá (nếu không là hàng «đính đá»).
  if (hit?.nhom === 'Đá quý' && hit.i > 0) hit = null;
  return { sach: s, nhom: hit?.nhom || null, chac: hit?.i === 0 };
}

function nhomTheoPos(pos) {
  const p = String(pos || '').normalize('NFC').toLowerCase().trim();
  return POS.find(([re]) => re.test(p))?.[1] || null;
}

const tuongDuong = (a, b) =>
  a === b || (['Lắc tay', 'Vòng'].includes(a) && ['Lắc tay', 'Vòng'].includes(b));

/** Trả nhóm đúng nếu mã đang sai nhóm, ngược lại null. */
function nhomDungNeuSai({ ten_san_pham: ten, chung_loai: dang, chung_loai_pos: pos, loai_ma: loaiMa }) {
  const t = nhomTheoTen(ten);
  if (loaiMa === 'Hộp/Phụ kiện' || BO_TEN.test(t.sach)) return null;
  if (BO_POS.test(String(pos || '').normalize('NFC').toLowerCase().trim())) return null;
  const p = nhomTheoPos(pos);
  const dung = t.chac ? t.nhom : p || null;
  if (!dung || !dang || tuongDuong(dung, dang)) return null;
  return dung;
}

module.exports = { nhomDungNeuSai };
