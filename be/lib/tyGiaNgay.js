/**
 * Global: DT xuất nhân tỷ giá Vietcombank của ngày xuất, DT thành công nhân tỷ giá của ngày giao, như kế toán (chốt 31/12/2026).
 * Chỉ áp dụng cho việc xuất / giao từ ngày «tu» trong file; trước đó giữ nguyên. DT chốt theo tỷ giá ngày lên đơn, đã nhân sẵn khi kéo đơn.
 *
 * File be/.cache/ty_gia_global.json do scripts/sync_orders_funnel.js ghi: { luc, tu, co_dinh, ngay: { ngày: {THB,JPY,USD} }, khac: { mã đơn: tiền tệ } }.
 * hs_xuat, hs_tc = tỷ giá ngày xuất / giao chia tỷ giá đã nhân vào đơn. Chưa có file hoặc thiếu ngày thì hệ số là 1.
 */
const fs = require('fs');
const { duongDan } = require('./tepDuLieu');

const RE_HS = /\bhs_(xuat|tc)\b/;
const TIEN = new Set(['THB', 'JPY', 'USD', 'VND']);
const laNgay = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d);

let nho = { mtime: 0, bang: null };
function doc() {
  const f = duongDan('ty_gia_global');
  let mtime;
  try {
    mtime = fs.statSync(f).mtimeMs;
  } catch {
    return null;
  }
  if (mtime !== nho.mtime) {
    try {
      const j = JSON.parse(fs.readFileSync(f, 'utf8'));
      const dong = Object.entries(j.ngay || {}).filter(([d]) => laNgay(d) && d >= j.tu)
        .flatMap(([d, o]) => Object.entries(o).filter(([c, v]) => TIEN.has(c) && Number(v) > 0).map(([c, v]) => [d, c, Number(v)]));
      const khac = Object.entries(j.khac || {}).filter(([k, c]) => /^\w+$/.test(k) && TIEN.has(c));
      const cd = j.co_dinh || {};
      const du = laNgay(j.tu) && dong.length && ['THB', 'JPY', 'USD'].every((c) => Number(cd[c]) > 0);
      nho = { mtime, bang: du ? { tu: j.tu, dong, khac, cd } : null };
    } catch (e) {
      console.warn('[ty-gia-ngay]', e.message);
      nho = { mtime, bang: null };
    }
  }
  return nho.bang;
}

/** { cot, ghep } để thêm vào câu đọc bảng đơn (bí danh m_). */
function manhSql() {
  const b = doc();
  if (!b) return { cot: ', 1::float8 AS hs_xuat, 1::float8 AS hs_tc', ghep: '' };
  const mang = (ds, kieu) => `'{${ds.join(',')}}'::${kieu}[]`;
  const bang = `(SELECT unnest(${mang(b.dong.map((x) => x[0]), 'date')}) AS d, unnest(${mang(b.dong.map((x) => x[1]), 'text')}) AS c, unnest(${mang(b.dong.map((x) => x[2]), 'float8')}) AS v)`;
  const tien = `coalesce(tk_.c, CASE WHEN m_.kho = 'KHO THÁI LAN' THEN 'THB' WHEN m_.kho = 'KHO MỸ' THEN 'USD' ELSE 'JPY' END)`;
  // Tỷ giá đã nhân vào đơn: đơn lên từ «tu» là tỷ giá ngày lên đơn, đơn cũ là tỷ giá cố định.
  const cu = `(CASE WHEN m_.ngay >= '${b.tu}'::date THEN tc0_.v ELSE CASE ${tien} WHEN 'THB' THEN ${Number(b.cd.THB)} WHEN 'JPY' THEN ${Number(b.cd.JPY)} WHEN 'USD' THEN ${Number(b.cd.USD)} END END)`;
  return {
    cot: `, coalesce(tx_.v / ${cu}, 1)::float8 AS hs_xuat, coalesce(tt_.v / ${cu}, 1)::float8 AS hs_tc`,
    ghep: ` LEFT JOIN (SELECT unnest(${mang(b.khac.map((x) => x[0]), 'text')}) AS k, unnest(${mang(b.khac.map((x) => x[1]), 'text')}) AS c) tk_ ON tk_.k = m_.order_id
      LEFT JOIN ${bang} tc0_ ON tc0_.d = m_.ngay AND tc0_.c = ${tien}
      LEFT JOIN ${bang} tx_ ON tx_.d = m_.ngay_xuat AND tx_.c = ${tien}
      LEFT JOIN ${bang} tt_ ON tt_.d = m_.ngay_thanh_cong AND tt_.c = ${tien}`,
  };
}

module.exports = { RE_HS, manhSql };
