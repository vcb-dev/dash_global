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

const GOC_BE = path.basename(path.dirname(__dirname)) === 'dist' ? path.join(__dirname, '..', '..') : path.join(__dirname, '..');
const FILE_DOI = path.join(GOC_BE, '.cache', 'don_doi_global.json');
const TTL = 10 * 60 * 1000;
const NGAY_TOI_DA = 150;
const HUY = new Set(['returned', 'canceled', 'part_returned']);

const SQL_CAP = `SELECT n.order_id AS moi, n.trang_thai_ten AS moi_st, n.ngay::text AS moi_ngay, n.inserted_at::text AS moi_luc, n.tong_sau_giam::float AS moi_tien,
    c.order_id AS cu, c.trang_thai_ten AS cu_st, c.inserted_at::text AS cu_luc, c.tong_sau_giam::float AS cu_tien, n.ngay - c.ngay AS cach,
    EXISTS (SELECT 1 FROM global.fact_don_hang_ct_moi_nhat a JOIN global.fact_don_hang_ct_moi_nhat b ON b.spu_key = a.spu_key
      WHERE a.order_id = n.order_id AND b.order_id = c.order_id) AS trung_ma
  FROM global.fact_don_hang_moi_nhat n
  LEFT JOIN global.fact_don_hang_moi_nhat c ON c.order_id <> n.order_id AND c.inserted_at < n.inserted_at AND c.tong_sau_giam > 0
    AND (nullif(c.customer_id,'') = n.customer_id
      OR (length(regexp_replace(coalesce(n.bill_phone,''),'[^0-9]','','g')) > 7
        AND regexp_replace(coalesce(c.bill_phone,''),'[^0-9]','','g') = regexp_replace(n.bill_phone,'[^0-9]','','g')))
  WHERE n.order_id = ANY($1) AND n.tong_sau_giam > 0`;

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

let luu = null;
let dang = null;
async function lay(q) {
  if (luu && Date.now() - luu.at < TTL) return luu.kq;
  dang = dang || (async () => {
    const don = docFile();
    const ids = Object.keys(don);
    const kq = tinhTru(ids.length ? await q(SQL_CAP, [ids]) : [], don);
    const keys = [...kq.tru.keys()];
    kq.sql = `(SELECT unnest('{${keys.join(',')}}'::text[]) AS k, unnest('{${keys.map((k) => kq.tru.get(k)).join(',')}}'::numeric[]) AS tru)`;
    luu = { at: Date.now(), kq };
    return kq;
  })().finally(() => { dang = null; });
  return dang;
}

const RE_DON = /(?:"global"|\bglobal)\.(?:"fact_don_hang_moi_nhat"|fact_don_hang_moi_nhat\b)/g;
const RE_TAM = /\bglobal\.don_doi_tam\b/g;
const canApDung = (sql) => (/\b(tien_goc|dem_don)\b/.test(sql) && sql.search(RE_DON) >= 0) || sql.search(RE_TAM) >= 0;
function thayBang(sql, bang) {
  const s = /\b(tien_goc|dem_don)\b/.test(sql)
    ? sql.replace(RE_DON, () => `(SELECT m_.*, greatest(m_.tong_sau_giam - coalesce(x_.tru,0), 0) AS tien_goc, x_.k IS NULL AS dem_don FROM global.fact_don_hang_moi_nhat m_ LEFT JOIN ${bang} x_ ON x_.k = m_.order_id)`)
    : sql;
  return s.replace(RE_TAM, () => bang);
}

module.exports = { canApDung, thayBang, lay, tinhTru, FILE_DOI };
