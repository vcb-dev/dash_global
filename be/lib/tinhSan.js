/**
 * Tính sẵn phần «ngày hàng về kho» (sqlVeKhoChuaDu60 ở queries.js): nặng khoảng 0,5 giây mà nhiều câu của nhiều trang cùng cần,
 * trong khi kết quả chỉ phụ thuộc thị trường và ngày chốt. Phần nằm giữa hai dấu TU, DEN được chạy riêng một lần, giữ 10 phút,
 * rồi đặt thẳng danh sách mã vào câu. Mã không có ngày nào thì bỏ khỏi danh sách (các câu đều LEFT JOIN nên kết quả như cũ).
 */
const TU = '/*ve*/';
const DEN = '/*het ve*/';
const TTL = 10 * 60_000;
const TOI_DA = 60;

const luu = new Map(); // thị trường + câu → { at, bang: Promise<chuỗi SQL> }

const chu = (v) => (v == null ? 'NULL' : '"' + String(v).replace(/["\\]/g, '\\$&').replace(/'/g, "''") + '"');
const mang = (ds, kieu) => `unnest('{${ds.map(chu).join(',')}}'::${kieu}[])`;

function lapBang(rows) {
  const ds = rows.filter((r) => r.ngay_ve || r.ngay_co_hang);
  return `(SELECT ${mang(ds.map((r) => r.spu_key), 'text')} AS spu_key, ${mang(ds.map((r) => r.kho), 'text')} AS kho,
    ${mang(ds.map((r) => r.ngay_ve), 'date')} AS ngay_ve, ${mang(ds.map((r) => r.ngay_co_hang), 'date')} AS ngay_co_hang)`;
}

/** Thay $n bằng ngày thật; có tham số không phải ngày thì trả null (giữ nguyên câu cũ). */
function dienNgay(cau, params) {
  let ok = true;
  const s = cau.replace(/\$(\d+)/g, (_, n) => {
    const v = params?.[Number(n) - 1];
    const d = v instanceof Date ? v.toISOString().slice(0, 10) : String(v ?? '');
    if (!/^\d{4}-\d\d-\d\d$/.test(d)) ok = false;
    return `'${d}'`;
  });
  return ok ? s : null;
}

function layBang(cau, q, tt) {
  const khoa = `${tt}|${cau}`;
  const co = luu.get(khoa);
  if (co && Date.now() - co.at < TTL) return co.bang;
  const bang = q(`SELECT v.spu_key, v.kho, v.ngay_ve::text AS ngay_ve, v.ngay_co_hang::text AS ngay_co_hang FROM ${cau} v`).then(lapBang);
  const moi = { at: Date.now(), bang };
  luu.set(khoa, moi);
  bang.catch(() => { if (luu.get(khoa) === moi) luu.delete(khoa); });
  if (luu.size > TOI_DA) luu.delete(luu.keys().next().value);
  return bang;
}

/** q(sql) → rows, tt: thị trường. */
async function thay(sql, params, q, tt) {
  if (!sql.includes(TU)) return sql;
  const phan = sql.split(TU);
  const ra = await Promise.all(phan.slice(1).map(async (x) => {
    const i = x.indexOf(DEN);
    const cau = dienNgay(x.slice(0, i), params);
    return (cau ? await layBang(cau, q, tt) : x.slice(0, i)) + x.slice(i + DEN.length);
  }));
  return phan[0] + ra.join('');
}

module.exports = { TU, DEN, thay };
