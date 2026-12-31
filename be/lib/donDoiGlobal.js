/**
 * Đơn đổi hàng Global: DT chốt chỉ tính 1 đơn, DT xuất vẫn tính cả hai lần xuất (chốt 28/12/2026).
 *
 * Khách đổi size / đổi hàng thì sale tạo đơn mới đủ giá, đơn cũ chuyển sang hoàn. DT chốt giữ nguyên cả đơn hoàn nên
 * phải bỏ đơn cũ, chỉ tính đơn mới, cả tiền (tien_goc) lẫn số đơn (dem_don) — cùng đơn với DT thành công.
 * Đơn đổi đã hủy / hoàn mà không có đơn nào thay tiếp thì bỏ đơn đổi, giữ đơn cũ.
 * Nhận biết: ghi chú đơn mới có chữ «đơn đổi …» (scripts/nap_don_doi_global.js đọc từ POS ghi ra file) và cùng khách có đơn trước đó.
 * Số trong ghi chú có khi là giá tiền nên chỉ nhận là mã đơn cũ khi đơn đó cùng khách. DT thành công không đổi.
 * Chỉ ĐỌC database. db.js gọi cho các câu có tien_goc, dem_don hoặc global.don_doi_tam.
 */
const fs = require('fs');
const path = require('path');

const tyGiaNgay = require('./tyGiaNgay');
const GOC_BE = path.basename(path.dirname(__dirname)) === 'dist' ? path.join(__dirname, '..', '..') : path.join(__dirname, '..');
const FILE_DOI = path.join(GOC_BE, '.cache', 'don_doi_global.json');
const TTL = 10 * 60 * 1000;
const NGAY_TOI_DA = 150;
const HUY = new Set(['returned', 'canceled', 'part_returned']);

// Ghép theo mã khách và theo số điện thoại ở hai nhánh riêng: gộp bằng OR thì database phải so từng cặp đơn (gần 2 giây).
const SQL_CAP = `WITH d AS MATERIALIZED (
    SELECT order_id, trang_thai_ten, ngay, inserted_at, tong_sau_giam, nullif(customer_id,'') AS khach,
      nullif(regexp_replace(coalesce(bill_phone,''),'[^0-9]','','g'),'') AS so
    FROM global.fact_don_hang_moi_nhat WHERE tong_sau_giam > 0
  ), n AS MATERIALIZED (SELECT * FROM d WHERE order_id = ANY($1)
  ), cap AS MATERIALIZED (
    SELECT n.order_id AS moi, c.order_id AS cu FROM n JOIN d c ON c.khach = n.khach
    UNION
    SELECT n.order_id, c.order_id FROM n JOIN d c ON c.so = n.so WHERE length(n.so) > 7
  ), hop AS MATERIALIZED (
    SELECT n.order_id AS moi, c.* FROM cap JOIN n ON n.order_id = cap.moi JOIN d c ON c.order_id = cap.cu
    WHERE c.order_id <> n.order_id AND c.inserted_at < n.inserted_at)
  SELECT n.order_id AS moi, n.trang_thai_ten AS moi_st, n.ngay::text AS moi_ngay, n.inserted_at::text AS moi_luc, n.tong_sau_giam::float AS moi_tien,
    c.order_id AS cu, c.trang_thai_ten AS cu_st, c.inserted_at::text AS cu_luc, c.tong_sau_giam::float AS cu_tien, n.ngay - c.ngay AS cach,
    EXISTS (SELECT 1 FROM global.fact_don_hang_ct_moi_nhat a JOIN global.fact_don_hang_ct_moi_nhat b ON b.spu_key = a.spu_key
      WHERE a.order_id = n.order_id AND b.order_id = c.order_id) AS trung_ma
  FROM n LEFT JOIN hop c ON c.moi = n.order_id`;

/** Chọn đơn cũ: mã có trong ghi chú → đơn hoàn / hủy gần nhất → đơn gần nhất trùng mã hàng (chỉ khi đơn mới còn hiệu lực). */
function chonCu(ds, ma) {
  const s = [...ds].sort((a, b) => (a.cu_luc < b.cu_luc ? 1 : -1));
  const gan = s.filter((x) => x.cach <= NGAY_TOI_DA);
  const conHieuLuc = !['returned', 'canceled'].includes(ds[0].moi_st);
  return s.find((x) => ma.includes(x.cu)) || gan.find((x) => HUY.has(x.cu_st)) || (conHieuLuc && gan.find((x) => x.trung_ma)) || null;
}

function tinhTru(cap, maTheoDon) {
  const theoMoi = new Map();
  for (const x of cap) theoMoi.set(x.moi, [...(theoMoi.get(x.moi) || []), x]);
  const capDoi = [];
  const tru = new Map();
  const chiTiet = [];
  const canhBao = [];
  for (const [moi, ds] of theoMoi) {
    const co = ds.filter((x) => x.cu);
    const c = co.length ? chonCu(co, maTheoDon[moi] || []) : null;
    if (!c) {
      if (!['returned', 'canceled'].includes(ds[0].moi_st)) canhBao.push({ id: moi, ngay: ds[0].moi_ngay, tien: ds[0].moi_tien });
      continue;
    }
    capDoi.push(c);
  }
  const laCu = new Set(capDoi.map((c) => c.cu));
  for (const c of capDoi) {
    const { moi } = c;
    const boMoi = ['returned', 'canceled'].includes(c.moi_st) && !laCu.has(moi);
    const k = boMoi ? moi : c.cu;
    const t = Math.min(c.cu_tien, c.moi_tien);
    tru.set(k, Math.min((tru.get(k) || 0) + t, boMoi ? c.moi_tien : c.cu_tien));
    chiTiet.push({ moi, cu: c.cu, ngay: c.moi_ngay, tien_cu: c.cu_tien, tien_moi: c.moi_tien, tru: t, tru_o: k, cu_st: c.cu_st, moi_st: c.moi_st });
  }
  return { tru, chiTiet, canhBao };
}

/** Mã đơn đổi → các số có trong ghi chú; chưa chạy nap_don_doi_global.js thì rỗng và không trừ gì. */
function docFile() {
  try {
    return JSON.parse(fs.readFileSync(FILE_DOI, 'utf8')).don || {};
  } catch (e) {
    console.warn('[don-doi-global]', e.code === 'ENOENT' ? 'chưa có file đơn đổi, chạy scripts/nap_don_doi_global.js' : e.message);
    return {};
  }
}

/** Như donDoi.js: chưa ai nạp gì mới thì khỏi đọc lại. */
const conMoi = (at) => Date.now() - at < TTL || (Date.now() - at < 6 * 3_600_000 && require('./phienBanDuLieu').conDung(at));

let luu = null;
let dang = null;
async function lay(q) {
  if (luu && conMoi(luu.at)) return luu.kq;
  dang = dang || (async () => {
    const don = docFile();
    const ids = Object.keys(don);
    const kq = tinhTru(ids.length ? await q(SQL_CAP, [ids]) : [], don);
    const keys = [...kq.tru.keys()];
    kq.sql = `(SELECT unnest('{${keys.join(',')}}'::text[]) AS k, unnest('{${keys.map((k) => kq.tru.get(k)).join(',')}}'::numeric[]) AS tru)`;
    luu = { at: Date.now(), kq };
    return kq;
  })().finally(() => { dang = null; });
  // Vừa hết hạn: trả bản đang có, nạp bản mới ở phía sau (giống donDoi.js).
  if (luu && Date.now() - luu.at < 2 * TTL) {
    dang.catch((e) => console.warn('[don-doi-global] nạp lại lỗi:', e.message));
    return luu.kq;
  }
  return dang;
}

const RE_DON = /(?:"global"|\bglobal)\.(?:"fact_don_hang_moi_nhat"|fact_don_hang_moi_nhat\b)/g;
const RE_TAM = /\bglobal\.don_doi_tam\b/g;
const RE_COT = /\b(tien_goc|dem_don|hs_xuat|hs_tc)\b/;
const canApDung = (sql) => (RE_COT.test(sql) && sql.search(RE_DON) >= 0) || sql.search(RE_TAM) >= 0;
function thayBang(sql, bang) {
  const tg = tyGiaNgay.RE_HS.test(sql) ? tyGiaNgay.manhSql() : { cot: '', ghep: '' };
  const s = RE_COT.test(sql)
    ? sql.replace(RE_DON, () => `(SELECT m_.*, greatest(m_.tong_sau_giam - coalesce(x_.tru,0), 0) AS tien_goc, x_.k IS NULL AS dem_don${tg.cot} FROM global.fact_don_hang_moi_nhat m_ LEFT JOIN ${bang} x_ ON x_.k = m_.order_id${tg.ghep})`)
    : sql;
  return s.replace(RE_TAM, () => bang);
}

module.exports = { canApDung, thayBang, lay, tinhTru, FILE_DOI };
