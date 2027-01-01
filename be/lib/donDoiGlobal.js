/**
 * Đơn đổi hàng Global: đổi khi đơn cũ chưa xuất kho thì DT chốt chỉ tính 1 đơn; đơn cũ đã xuất rồi mới đổi thì chốt giữ nguyên,
 * tính cả hai đơn như DT xuất (chốt 01/01/2027).
 *
 * Khách đổi size / đổi hàng thì sale tạo đơn mới đủ giá, đơn cũ chuyển sang hoàn. DT chốt giữ nguyên cả đơn hoàn nên
 * đơn cũ chưa xuất thì phải bỏ, chỉ tính đơn mới, cả tiền (tien_goc) lẫn số đơn (dem_don) — cùng đơn với DT thành công.
 * Đơn đổi đã hủy / hoàn mà không có đơn nào thay tiếp thì bỏ đơn đổi, giữ đơn cũ.
 * Nhận biết: ghi chú đơn mới có chữ «đơn đổi …» (scripts/nap_don_doi_global.js đọc từ POS ghi ra file) và cùng khách có đơn trước đó.
 * Số trong ghi chú có khi là giá tiền nên chỉ nhận là mã đơn cũ khi đơn đó cùng khách.
 *
 * DT thành công (chốt 31/12/2026, cùng cách Việt Nam): đơn giao xong là tính đủ ở ngày giao; khách trả thì chỉ trừ món bị trả, trừ vào ngày trả.
 * Mỗi đơn có trả là thêm một dòng đơn âm «4358~TRA» (la_tra) kèm dòng hàng bị trả, chỉ có trong câu dùng bu_tc. Đơn trả hết mọi món thì không đếm (dem_tc = false).
 * Đơn trả một phần, POS lúc trừ sẵn tiền món trả vào tong_sau_giam lúc không: trừ sẵn rồi thì cộng lại ở ngày giao (bu_tc), chưa thì tính từ món trả.
 * Dòng trừ nhân tỷ giá ngày giao của chính đơn đó, nên đơn trả hết trừ đúng bằng số đã cộng.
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
    SELECT order_id, trang_thai_ten, ngay, inserted_at, tong_sau_giam, ngay_xuat IS NOT NULL AS xuat, nullif(customer_id,'') AS khach,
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
    c.order_id AS cu, c.trang_thai_ten AS cu_st, c.inserted_at::text AS cu_luc, c.tong_sau_giam::float AS cu_tien, c.xuat AS cu_xuat, n.ngay - c.ngay AS cach,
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

// Đơn khách đã nhận rồi trả. tien_tra: tiền các món bị trả sau khi chia đều giảm giá của đơn.
const SQL_TRA = `SELECT o.order_id AS k, o.trang_thai_ten = 'returned' AS tra_het, o.tong_sau_giam::float AS con, (o.tong_tien - o.tong_giam)::float AS goc,
    greatest(o.ngay_thanh_cong, coalesce(o.ngay_hoan, o.ngay_hoan_1p, o.ngay_thanh_cong))::text AS ngay,
    (coalesce((SELECT sum(greatest(coalesce(c.gia_niem_yet,0) - coalesce(c.tong_giam_dong,0) / nullif(c.so_luong,0), 0) * least(c.so_luong_tra, c.so_luong))
      FROM global.fact_don_hang_ct_moi_nhat c WHERE c.order_id = o.order_id AND c.so_luong > 0), 0) * (1 - coalesce(o.tong_giam / nullif(o.tong_tien,0), 0)))::float AS tien_tra
  FROM global.fact_don_hang_moi_nhat o WHERE o.trang_thai_ten IN ('returned','part_returned') AND o.ngay_thanh_cong IS NOT NULL`;

/** Mỗi đơn có trả: tien = số trừ ở ngày trả, bu = phần POS đã trừ sẵn phải cộng lại ở ngày giao, het = khách không giữ món nào. */
function tinhTra(ds) {
  return ds.map((o) => {
    if (o.tra_het) return { k: o.k, ngay: o.ngay, tien: o.con, bu: 0, het: true };
    const daTru = o.goc - o.con > 1;
    const bu = daTru ? o.goc - o.con : 0;
    const tien = daTru ? bu : Math.min(o.con, o.tien_tra);
    return { k: o.k, ngay: o.ngay, tien, bu, het: o.con + bu - tien < 1000 };
  });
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
    if (c.cu_xuat) continue; // đã xuất rồi mới đổi: chốt giữ cả hai đơn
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
    const [cap, dsTra] = await Promise.all([ids.length ? q(SQL_CAP, [ids]) : [], q(SQL_TRA)]);
    const kq = tinhTru(cap, don);
    kq.tra = tinhTra(dsTra);
    const mang = (f, kieu) => `unnest('{${kq.tra.map(f).join(',')}}'::${kieu}[])`;
    kq.sqlTra = `(SELECT ${mang((x) => x.k, 'text')} AS k, ${mang((x) => x.ngay, 'date')} AS ngay, ${mang((x) => x.tien, 'numeric')} AS tien, ${mang((x) => x.bu, 'numeric')} AS bu, ${mang((x) => x.het, 'boolean')} AS het)`;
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
const RE_CT = /(?:"global"|\bglobal)\.(?:"fact_don_hang_ct_moi_nhat"|fact_don_hang_ct_moi_nhat\b)/g;
const RE_TY_LE = /(?:"global"|\bglobal)\.(?:"mv_order_dt_clean"|mv_order_dt_clean\b)/g;
const RE_COT = /\b(tien_goc|dem_don|hs_xuat|hs_tc|bu_tc|dem_tc|la_tra)\b/;
const canApDung = (sql) => (RE_COT.test(sql) && sql.search(RE_DON) >= 0) || sql.search(RE_TAM) >= 0;

const COT = ['lan_tai', 'ngay', 'order_id', 'system_id', 'kho', 'trang_thai', 'trang_thai_ten', 'customer_id', 'customer_code', 'bill_phone', 'bill_name', 'kenh',
  'ads_source', 'nv_ban', 'nv_tao', 'tong_tien', 'tong_giam', 'tong_sau_giam', 'so_luong', 'is_livestream', 'ly_do_tra', 'inserted_at', 'ngay_xuat',
  'ngay_thanh_cong', 'ngay_hoan', 'ngay_huy', 'ngay_hoan_1p'];
// Dòng đơn âm: tiền chốt / xuất bằng 0, không đếm đơn, không có ngày xuất nên không lọt vào chốt / xuất / hoàn.
const COT_TRA = {
  order_id: "r_.k || '~TRA'", trang_thai_ten: "'delivered'::text", tong_tien: '0::numeric', tong_giam: '0::numeric', tong_sau_giam: '-r_.tien', so_luong: '0::numeric',
  ngay_xuat: 'NULL::date', ngay_thanh_cong: 'r_.ngay', ngay_hoan: 'NULL::date', ngay_huy: 'NULL::date', ngay_hoan_1p: 'NULL::date',
};
const COT_CT = ['lan_tai', 'ngay', 'order_id', 'line_no', 'kho', 'sku', 'spu_key', 'ten_san_pham', 'size', 'so_luong', 'gia_niem_yet', 'gia_niem_yet_goc',
  'gia_von_tb', 'giam_moi_sp', 'giam_theo_phan_tram', 'tong_giam_dong', 'so_luong_tra', 'is_bonus'];
const SL_TRA = 'least(c_.so_luong_tra, c_.so_luong)';
const COT_CT_TRA = { order_id: "r_.k || '~TRA'", so_luong: SL_TRA, tong_giam_dong: `c_.tong_giam_dong * ${SL_TRA} / c_.so_luong` };
const TC_TU = '/*tc*/';
const TC_DEN = '/*het tc*/';

/** kq: kết quả lay(). */
function thayBang(sql, kq) {
  const bang = kq.sql;
  if (!RE_COT.test(sql)) return sql.replace(RE_TAM, () => bang);
  const tg = tyGiaNgay.RE_HS.test(sql) ? tyGiaNgay.manhSql() : { cot: '', ghep: '' };
  const cotTra = /\b(bu_tc|dem_tc|la_tra)\b/.test(sql);
  const don = `SELECT ${COT.map((c) => 'm_.' + c).join(', ')}, greatest(m_.tong_sau_giam - coalesce(x_.tru,0), 0) AS tien_goc, x_.k IS NULL AS dem_don${
    cotTra ? ', coalesce(t_.bu, 0) AS bu_tc, NOT coalesce(t_.het, false) AS dem_tc, false AS la_tra' : ''}${tg.cot}
    FROM global.fact_don_hang_moi_nhat m_ LEFT JOIN ${bang} x_ ON x_.k = m_.order_id${cotTra ? ` LEFT JOIN ${kq.sqlTra} t_ ON t_.k = m_.order_id` : ''}${tg.ghep}`;
  const thuong = (s) => s.replace(RE_DON, () => `(${don})`);
  if (!/\bbu_tc\b/.test(sql) || !kq.tra.length) return thuong(sql).replace(RE_TAM, () => bang);

  // Chỉ câu tính tiền thành công mới ghép dòng trừ hàng trả; câu dài thì chỉ phần nằm giữa hai dấu TC_TU, TC_DEN (như donDoi.js).
  const ghepTra = (s) => s.replace(RE_DON, () => `(${don} UNION ALL SELECT * FROM tra_don_)`)
    .replace(RE_CT, () => `(SELECT ${COT_CT.join(', ')} FROM global.fact_don_hang_ct_moi_nhat UNION ALL SELECT * FROM tra_dong_)`)
    .replace(RE_TY_LE, () => '(SELECT order_id, rev_all, rev_ok FROM global.mv_order_dt_clean UNION ALL SELECT * FROM tra_ty_le_)');
  const s = sql.includes(TC_TU)
    ? sql.split(TC_TU).map((x, i) => {
      if (!i) return thuong(x);
      const [trong, ...ngoai] = x.split(TC_DEN);
      return ghepTra(trong) + thuong(ngoai.join(TC_DEN));
    }).join('')
    : ghepTra(sql);
  const { ODC_LINE_REV, DV_LINE_OK } = require('./queries'); // gọi muộn vì queries.js cần db.js
  const phan = `tra_don_ AS MATERIALIZED (SELECT ${COT.map((c) => `${COT_TRA[c] || 'm_.' + c} AS ${c}`).join(', ')}, 0::numeric AS tien_goc, false AS dem_don, 0::numeric AS bu_tc, false AS dem_tc, true AS la_tra${tg.cot}
      FROM ${kq.sqlTra} r_ JOIN global.fact_don_hang_moi_nhat m_ ON m_.order_id = r_.k${tg.ghep} WHERE r_.tien > 0),
    tra_dong_ AS MATERIALIZED (SELECT ${COT_CT.map((c) => `${COT_CT_TRA[c] || 'c_.' + c} AS ${c}`).join(', ')}
      FROM ${kq.sqlTra} r_ JOIN global.fact_don_hang_ct_moi_nhat c_ ON c_.order_id = r_.k WHERE r_.tien > 0 AND c_.so_luong > 0 AND c_.so_luong_tra > 0),
    tra_ty_le_ AS MATERIALIZED (SELECT ct.order_id, sum(${ODC_LINE_REV})::float8 AS rev_all, sum(${ODC_LINE_REV}) FILTER (WHERE ${DV_LINE_OK})::float8 AS rev_ok
      FROM tra_dong_ ct LEFT JOIN global.dim_spu d ON d.spu_key = ct.spu_key GROUP BY ct.order_id)`;
  const t = s.replace(RE_TAM, () => bang);
  return /^\s*WITH\s/i.test(t) ? t.replace(/^\s*WITH\s/i, () => `WITH ${phan}, `) : `WITH ${phan} ${t}`;
}

module.exports = { canApDung, thayBang, lay, tinhTru, tinhTra, FILE_DOI };
