/**
 * Đơn đổi hàng Việt Nam: chỉ tính phần khách trả thêm (chốt 25/12/2026).
 *
 * Khách đổi hàng thì sale tạo thêm 1 đơn mới đủ giá trên Sapo, đơn cũ vẫn giữ nguyên tiền → cộng cả hai là tính 2 lần.
 *   - Đơn cũ khách ĐÃ trả đủ  → trừ giá trị hàng trả lại vào ĐƠN MỚI (HK117166 1,95tr đổi sang HK124517 1,95tr → đơn mới 0đ).
 *   - Đơn cũ khách CHƯA trả đủ → tiền thật nằm ở đơn mới, trừ vào ĐƠN CŨ (HK122687 mới cọc 100k → HK128367 tính đủ).
 * Giá trị hàng trả lại lấy từ phiếu trả hàng Sapo («HK124041-R1» trong fact_stock_move); chưa có phiếu thì lấy
 * số nhỏ hơn giữa đơn cũ và đơn mới.
 * Đơn khách đã trả hết hàng mà chưa thu tiền (chốt 25/12/2026): Sapo ghi return_status «returned» nhưng financial_status
 * vẫn «pending» nên database để là đơn đang chờ → coi là đơn hoàn. Nhận biết: chưa thanh toán và mọi dòng còn 0 món.
 * Khách mới cọc mà hàng đã về lại kho hết (chốt 27/12/2026): khách mất cọc, chỉ tính tiền cọc, không tính cả đơn
 * (HK117169 giá 1,1tr cọc 50k → 50k). Tiền đã thu đọc từ file do scripts/nap_tien_coc.js ghi; đơn chưa có trong file thì tính như cũ.
 * Doanh thu thành công (chốt 28/12/2026, cùng cách kế toán): đơn giao xong là tính đủ ở ngày giao, khách còn thiếu tiền cũng tính (chốt 29/12/2026); khách trả
 * thì chỉ trừ MÓN bị trả, trừ vào NGÀY TRẢ (hàng về kho; chưa về kho thì chưa trừ). Mỗi phiếu trả là một dòng đơn âm «HK124589~TRA1» (la_tra) kèm dòng hàng riêng,
 * chỉ có trong câu truy vấn dùng bu_tc. Đơn trả hết mọi món thì không đếm (dem_tc = false).
 * Đơn cũ đã trừ hàng trả thì đơn đổi được tính đủ giá ở thành công (cột bu_tc). Phiếu trả đọc từ file do scripts/nap_don_tra.js ghi;
 * file cũ chưa có từng món thì bỏ cả đơn có trả hàng.
 * DT chốt và DT xuất (chốt 28/12/2026, cột tien_goc): giữ giá trị ban đầu, không trừ hủy / hoàn / mất cọc, riêng khách đổi
 * khi đơn cũ CHƯA xuất kho thì chỉ tính 1 đơn (đơn mới), cả tiền lẫn số đơn (cột dem_don), và chỉ ở DT chốt. Đơn cũ đã xuất rồi mới đổi thì
 * chốt của ngày đó giữ nguyên, tính cả hai đơn như DT xuất (chốt 01/01/2027).
 * Ngoại lệ (chốt 28/12/2026): đơn sàn (TikTok Shop, Shopee…) hủy khi chưa xuất kho thì không tính DT chốt; đã xuất rồi mới hoàn vẫn tính.
 * Hủy khi hàng chưa rời kho rồi trả lại tiền (chốt 28/12/2026): Sapo ghi «refunded» nên database để là hoàn → coi là đơn hủy. Hoàn là hàng đã gửi rồi quay về.
 * Phí ship: DT xuất và thành công có tính, DT chốt không tính (chốt 29/12/2026, xem SHIP).
 *
 * Sale quên ghi chú (chốt 29/12/2026): tự nhận là đơn đổi khi cùng khách, đơn cũ đã trả đủ tiền và hàng đã về kho mà chưa hoàn tiền,
 * đơn mới lên cách ngày trả tối đa 20 ngày, và tiền «cọc» ghi ở đơn mới xấp xỉ giá đơn cũ (HK119021 1,65tr trả hàng → HK123784 «Cọc 1650k, thu 0»).
 * Chỉ bỏ ở DT chốt; DT xuất và thành công giữ nguyên. Thiếu một điều kiện thì không tự trừ, chỉ liệt kê ở scripts/kiem_tra_don_doi.js để hỏi sale.
 *
 * Chỉ ĐỌC database. db.js gọi apDung() cho mọi truy vấn nên mọi trang đều dùng chung một cách tính.
 */
const fs = require('fs');
const path = require('path');

// Bản build nằm ở be/dist/lib nên phải lùi thêm một cấp mới về be/.
const GOC_BE = path.basename(path.dirname(__dirname)) === 'dist' ? path.join(__dirname, '..', '..') : path.join(__dirname, '..');
const FILE_COC = path.join(GOC_BE, '.cache', 'tien_coc.json');
const FILE_TRA = path.join(GOC_BE, '.cache', 'don_tra.json');
const TTL = 10 * 60 * 1000;
const NGAY_TOI_DA = 150; // đơn cũ cách đơn đổi xa hơn mức này mà khác khách thì coi là ghi sai mã
const NOTE_DOI = '(đơn|hàng|lên|size|mẫu)[[:space:]]+đổi|đổi+[[:space:]]*(hàng|size|sang|đơn|cho|từ|mẫu|hoá|hóa|mã|hd|hđ|HK)|khách[[:space:]]+đổi';
// Không ghi chữ «đổi» nhưng có nhắc mã đơn cũ: «gửi lại đơn HK121642», «Đơn cũ: HK125432». Chỉ tính khi tìm ra đơn cũ.
const NOTE_GUI_LAI = '(đơn[[:space:]]+cũ|(gửi|lên|làm)[[:space:]]+lại).*HK[[:space:]]?[0-9]{5,6}';
const TU_NHAN = { ngay: 20, lech: 0.15, cocToiThieu: 300000 };
const COT = ['lan_tai', 'ngay', 'order_id', 'system_id', 'kho', 'trang_thai', 'trang_thai_ten', 'customer_id', 'customer_code',
  'bill_phone', 'bill_name', 'kenh', 'ads_source', 'nv_ban', 'nv_tao', 'tong_tien', 'tong_giam', 'tong_sau_giam', 'so_luong',
  'is_livestream', 'ly_do_tra', 'inserted_at', 'ngay_xuat', 'ngay_thanh_cong', 'ngay_huy', 'ngay_hoan', 'ngay_hoan_1p', 'shipping_province'];

/** Mã đơn cũ trong ghi chú; bỏ đoạn «đi cùng / gửi cùng đơn HK…» vì đó là đơn gửi chung. */
function maDonCu(note, tuMa) {
  const s = String(note || '').normalize('NFC').replace(/(đi|gửi|giao|ship)\s+(cùng|chung|kèm)[^,.;\n]*/gi, ' ');
  return [...new Set((s.match(/HK\s?\d{5,6}(?!\d)/gi) || []).map((x) => x.replace(/\s/g, '').toUpperCase()))].filter((x) => x !== tuMa);
}

/** Tiền cọc sale ghi trong ghi chú: «Cọc 1650k», «Cọc 1 triệu 600k», «cọc 2tr350k», «cọc 1tr5». Không có thì null. */
function tienCocGhiChu(note) {
  const m = String(note || '').normalize('NFC').toLowerCase()
    .match(/(?<!không )(?:cọc|coc|ck|chuyển khoản)\s*:?\s*(\d[\d.,]*)\s*(triệu|tr|k|đ)?(?:[ \t]*(\d+))?/);
  if (!m) return null;
  if (m[2] === 'triệu' || m[2] === 'tr') {
    const le = m[3] ? Number(m[3].padEnd(3, '0').slice(0, 3)) : 0;
    return parseFloat(m[1].replace(',', '.')) * 1e6 + le * 1e3;
  }
  const v = Number(m[1].replace(/[.,]/g, ''));
  return m[2] === 'k' || v < 100000 ? v * 1000 : v;
}

/** Đơn đổi mà sale quên ghi chú. ds: cặp đơn mới – đơn cũ cùng khách; mỗi đơn chỉ ghép một lần, cặp khớp tiền nhất trước. */
function tuNhanDoi(ds) {
  const xet = [];
  for (const x of ds) {
    const coc = tienCocGhiChu(x.note);
    if (coc == null || coc < TU_NHAN.cocToiThieu) continue;
    const lech = Math.abs(coc - x.tien_cu) / x.tien_cu;
    if (lech <= TU_NHAN.lech) xet.push({ ...x, coc, lech });
  }
  const daCo = new Set();
  const kq = [];
  for (const x of xet.sort((a, b) => a.lech - b.lech || a.cach - b.cach)) {
    if (daCo.has(x.k) || daCo.has('cu' + x.cu)) continue;
    daCo.add(x.k).add('cu' + x.cu);
    kq.push(x);
  }
  return kq;
}

/**
 * @param moi  đơn có ghi chú đổi hàng, cu: Map mã đơn → đơn cũ, phieu: Map mã đơn → giá trị hàng trả lại theo phiếu
 * @param cungKhach  Map order_key đơn đổi → đơn trước đó của cùng khách có phiếu trả hàng (dùng khi ghi chú thiếu / sai mã)
 * @returns {tru: Map order_key → tiền phải trừ, chiTiet, canhBao}
 */
function tinhTru(moi, cu, phieu, cungKhach = new Map()) {
  const tru = new Map();
  const daDung = new Map();
  const chiTiet = [];
  const canhBao = [];
  const cong = (k, v) => tru.set(k, (tru.get(k) || 0) + v);
  for (const n of [...moi].sort((a, b) => a.luc - b.luc)) {
    if (!(n.tien > 0)) continue;
    const ma = maDonCu(n.note, n.id);
    let ds = ma.map((m) => cu.get(m)).filter((o) => o && o.k !== n.k && o.luc <= n.luc
      && (n.luc - o.luc <= NGAY_TOI_DA * 86400 || (o.khach && o.khach === n.khach)));
    let doTheoKhach = false;
    if (!ds.length && cungKhach.has(n.k)) {
      ds = [cungKhach.get(n.k)];
      doTheoKhach = true;
    }
    if (!ds.length) {
      if (n.co_doi === false) continue;
      canhBao.push({ k: n.k, id: n.id, ngay: n.ngay, tien: n.tien, ly_do: ma.length ? 'Không tìm thấy đơn cũ ' + ma.join(', ') : 'Ghi chú không có mã đơn cũ' });
      continue;
    }
    let conLai = n.tien;
    let truMoi = 0;
    for (const o of ds) {
      if (!o.tinh) continue; // đơn cũ đã hủy/hoàn tiền: dash không tính nữa, đơn mới tính đủ
      const coPhieu = phieu.has(o.id);
      const giaTri = Math.min(o.tien, coPhieu ? phieu.get(o.id) : o.tien) - (daDung.get(o.k) || 0);
      const t = Math.max(0, Math.min(giaTri, conLai));
      if (!t) continue;
      daDung.set(o.k, (daDung.get(o.k) || 0) + t);
      conLai -= t;
      const daTra = o.fs === 'paid';
      if (daTra) truMoi += t;
      cong(daTra ? n.k : o.k, t);
      chiTiet.push({ moi: n.id, ngay: n.ngay, tien_moi: n.tien, moi_k: n.k, cu_k: o.k, cu_tc: o.co_tc, cu_xuat: o.co_xuat, cu: o.id, ngay_cu: o.ngay, tien_cu: o.tien, da_tra_don_cu: daTra, co_phieu: coPhieu, do_theo_khach: doTheoKhach, tru: t });
    }
    n.tinh_lai = n.tien - truMoi;
  }
  return { tru, chiTiet, canhBao };
}

/**
 * Đơn đổi ở DT chốt: đơn cũ đã xuất kho rồi mới đổi thì giữ cả hai đơn (chốt 01/01/2027). Đổi khi đơn cũ chưa xuất thì mỗi cặp chỉ tính 1 đơn,
 * cả tiền lẫn số đơn: bỏ đơn cũ, đơn mới tính đủ
 * — cùng đơn với DT thành công. Ngoại lệ: đơn cũ vẫn là doanh thu thành công thì giữ đơn cũ; đơn đổi đã hủy / hoàn mà không có
 * đơn nào thay tiếp thì bỏ đơn đổi. Đơn có trong Map trả về là đơn không đếm.
 */
function tinhTruChot(moi, cu, phieu, cungKhach, chiTiet, loaiTc) {
  const cap = chiTiet.filter((x) => !x.cu_xuat).map((x) => ({ n: { k: x.moi_k, tien: x.tien_moi, tinh: true }, o: { k: x.cu_k, tien: x.tien_cu }, t: x.tru,
    giuCu: x.da_tra_don_cu && x.cu_tc && !loaiTc.has(x.cu_k) }));
  const daCo = new Set(chiTiet.map((x) => x.moi_k + '|' + x.cu_k));
  for (const n of moi) {
    if (!(n.tien > 0) || n.loai_kho) continue;
    let ds = maDonCu(n.note, n.id).map((m) => cu.get(m)).filter((o) => o && o.k !== n.k && o.luc <= n.luc
      && (n.luc - o.luc <= NGAY_TOI_DA * 86400 || (o.khach && o.khach === n.khach)));
    if (!ds.length && cungKhach.has(n.k)) ds = [cungKhach.get(n.k)];
    for (const o of ds) {
      if (o.co_xuat || o.loai_kho || !(o.tien > 0) || daCo.has(n.k + '|' + o.k) || (n.tinh && o.tinh)) continue;
      cap.push({ n, o, t: Math.min(o.tien, phieu.has(o.id) ? phieu.get(o.id) : o.tien, n.tien), giuCu: false });
    }
  }
  const laCu = new Set(cap.map((x) => x.o.k));
  const tru = new Map();
  for (const x of cap) {
    const bo = x.giuCu || (!x.n.tinh && !laCu.has(x.n.k)) ? x.n : x.o;
    tru.set(bo.k, Math.min((tru.get(bo.k) || 0) + x.t, bo.tien));
  }
  return tru;
}

const SQL_DA_TRA_HET = `WITH c AS MATERIALIZED (
    SELECT m.system_id AS k, m.order_id AS id, m.ngay::text AS ngay, m.tong_tien::float AS tien, o.order_key
    FROM vietnam.fact_order o JOIN vietnam.mv_fact_don_hang m ON m.system_id = o.order_key::text
    WHERE o.financial_status = 'pending' AND o.cancelled_at IS NULL AND m.tong_sau_giam > 0 AND m.trang_thai_ten NOT IN ('canceled','returned')
  ), l AS MATERIALIZED (
    SELECT order_key FROM vietnam.fact_order_line WHERE order_key IN (SELECT order_key FROM c) GROUP BY 1 HAVING sum(coalesce(quantity,0)) = 0
  ), s AS MATERIALIZED (
    SELECT split_part(ma_phieu,'-R',1) AS id, min(ngay)::text AS ngay_hoan FROM vietnam.fact_stock_move WHERE loai = 'khach_tra' GROUP BY 1
  )
  SELECT c.k, c.id, c.ngay, c.tien, s.ngay_hoan FROM c JOIN l USING (order_key) LEFT JOIN s ON s.id = c.id`;

// Mới cọc / trả một phần, mọi món có tiền đều đã nhập lại kho (khach_tra chỉ ghi số đã nhập kho).
const SQL_COC_TRA_HET = `WITH tr AS MATERIALIZED (
    SELECT split_part(ma_phieu,'-R',1) AS id, upper(btrim(sku)) AS sku, sum(qty) AS sl FROM vietnam.fact_stock_move WHERE loai = 'khach_tra' GROUP BY 1,2
  ), o AS MATERIALIZED (
    SELECT order_key, order_name, subtotal_price FROM vietnam.fact_order
    WHERE financial_status = 'partially_paid' AND cancelled_at IS NULL AND subtotal_price > 0 AND order_name IN (SELECT id FROM tr)
  ), l AS (
    SELECT o.order_key, o.order_name, o.subtotal_price, upper(btrim(ol.sku)) AS sku, sum(coalesce(ol.quantity_goc, ol.quantity)) AS sl
    FROM o JOIN vietnam.fact_order_line ol USING (order_key) WHERE ol.line_amount > 0 GROUP BY 1,2,3,4
  )
  SELECT l.order_key::text AS k, l.order_name AS id, l.subtotal_price::float AS tien
  FROM l LEFT JOIN tr ON tr.id = l.order_name AND tr.sku = l.sku
  GROUP BY 1,2,3 HAVING bool_and(coalesce(tr.sl, 0) >= l.sl)`;

// Đơn đã giao mà khách có trả hàng hoặc đã hoàn tiền; thu đủ tiền hay chưa không quan trọng.
const SQL_LOAI_TC = `SELECT o.order_key::text AS k, o.order_name AS id, o.ngay_thanh_cong::text AS tc,
    coalesce(o.subtotal_price,0)::float AS tien FROM vietnam.fact_order o
  WHERE o.ngay_thanh_cong IS NOT NULL AND o.cancelled_at IS NULL
    AND (o.financial_status IN ('refunded','partially_refunded') OR o.order_key = ANY($1::bigint[])
      OR EXISTS (SELECT 1 FROM vietnam.fact_stock_move s WHERE s.loai = 'khach_tra' AND split_part(s.ma_phieu,'-R',1) = o.order_name))`;

/** {don: mã Sapo các đơn có phiếu trả, phieu: từng phiếu}; chưa chạy nap_don_tra.js thì chỉ nhận được phiếu có mã đơn HK. */
function docDonTra() {
  try {
    const f = JSON.parse(fs.readFileSync(FILE_TRA, 'utf8'));
    return { don: f.don || [], phieu: f.phieu || [] };
  } catch (e) {
    if (e.code !== 'ENOENT') console.warn('[don-doi] không đọc được đơn trả hàng:', e.message);
    return { don: [], phieu: [] };
  }
}

/** order_key → tiền khách đã đưa; chưa chạy nap_tien_coc.js thì rỗng. */
function docTienCoc() {
  try {
    return JSON.parse(fs.readFileSync(FILE_COC, 'utf8')).don || {};
  } catch (e) {
    if (e.code !== 'ENOENT') console.warn('[don-doi] không đọc được tiền cọc:', e.message);
    return {};
  }
}

/**
 * Phiếu trả của đơn đã thành công → dòng đơn âm. conLai: tiền đơn đang được tính ở thành công, trừ tối đa bằng số này.
 * @returns {don: [{id, k, ngay, tien, tl}], dong: [{id, spu, sku, sl, tien}], traHet: Set order_key}
 */
async function lapDongTra(q, dsDon, phieu, conLai) {
  const theo = new Map(dsDon.map((o) => [o.k, o]));
  const cua = phieu.filter((p) => p[1] && theo.has(p[0]) && p[2].some((m) => m[2] > 0));
  const { DV_LINE_OK } = require('./queries'); // nạp lúc chạy: queries.js cũng cần db.js
  const mon = new Map((await q(`SELECT ct.line_id::text AS l, ct.sku, ct.spu AS spu, (${DV_LINE_OK.replace(/\bct\.spu_key\b/g, 'ct.spu')}) AS ok
     FROM vietnam.fact_order_line ct LEFT JOIN vietnam.dim_spu d ON d.spu_key = ct.spu WHERE ct.order_key = ANY($1::bigint[])`,
  [[...new Set(cua.map((p) => p[0]))]])).map((x) => [x.l, x]));
  const kq = { don: [], dong: [], traHet: new Set() };
  const dem = new Map();
  for (const [k, ngay, ds] of cua.sort((a, b) => (a[1] < b[1] ? -1 : 1))) {
    const o = theo.get(k);
    const tong = ds.reduce((s, m) => s + m[2], 0);
    const tien = Math.min(tong, conLai.get(k));
    if (!(tien > 0)) continue;
    conLai.set(k, conLai.get(k) - tien);
    dem.set(k, (dem.get(k) || 0) + 1);
    const id = `${o.id}~TRA${dem.get(k)}`;
    let ok = 0;
    for (const [l, sl, t] of ds) {
      const m = mon.get(l) || {};
      if (m.ok) ok += t;
      kq.dong.push({ id, spu: m.spu || null, sku: m.sku || null, sl, tien: t });
    }
    kq.don.push({ id, k, ngay: ngay > o.tc ? ngay : o.tc, tien, tong, ok });
    if (conLai.get(k) < 1000) kq.traHet.add(k);
  }
  return kq;
}

async function docDonDoi(q) {
  const cot = `o.order_key::text AS k, o.order_name AS id, o.date_key::text AS ngay, extract(epoch FROM o.ordered_at)::float AS luc,
    coalesce(o.subtotal_price,0)::float AS tien, o.ngay_thanh_cong IS NOT NULL AS co_tc, o.financial_status AS fs, o.customer_key::text AS khach, o.ngay_xuat IS NOT NULL AS co_xuat,
    EXISTS (SELECT 1 FROM vietnam.dim_location l JOIN vietnam.kho_loai_tru x ON x.kho = l.name WHERE l.location_key = o.location_key) AS loai_kho,
    (o.cancelled_at IS NULL AND coalesce(o.financial_status,'') <> 'refunded'
      AND NOT EXISTS (SELECT 1 FROM vietnam.dim_location l JOIN vietnam.kho_loai_tru x ON x.kho = l.name WHERE l.location_key = o.location_key)) AS tinh`;
  // Các câu không phụ thuộc nhau chạy cùng lúc.
  const fTra = docDonTra();
  const daThu = docTienCoc();
  const [hoan, moiTatCa, ungVien, dsCoc, dsLoai] = await Promise.all([
    q(SQL_DA_TRA_HET),
    q(`SELECT ${cot}, o.note, normalize(o.note, NFC) ~* '${NOTE_DOI}' AS co_doi FROM vietnam.fact_order o
    WHERE normalize(o.note, NFC) ~* '${NOTE_DOI}|${NOTE_GUI_LAI}'`),
    q(`WITH p AS MATERIALIZED (
      SELECT split_part(ma_phieu,'-R',1) AS id, min(ngay) AS ngay FROM vietnam.fact_stock_move WHERE loai = 'khach_tra' AND ma_phieu LIKE 'HK%' GROUP BY 1)
    SELECT ${cot}, o.note, c.order_name AS cu, c.subtotal_price::float AS tien_cu, abs(o.date_key - p.ngay)::int AS cach
    FROM p JOIN vietnam.fact_order c ON c.order_name = p.id
    JOIN vietnam.fact_order o ON o.customer_key = c.customer_key AND o.ordered_at > c.ordered_at
      AND o.date_key BETWEEN p.ngay - ${TU_NHAN.ngay} AND p.ngay + ${TU_NHAN.ngay}
    WHERE c.financial_status = 'paid' AND c.cancelled_at IS NULL AND c.subtotal_price > 0 AND o.subtotal_price > 0
      AND normalize(o.note, NFC) ~* 'cọc|coc|ck|chuyển khoản'
      AND (SELECT count(*) FROM vietnam.fact_order z WHERE z.customer_key = o.customer_key) <= 20`),
    Object.keys(daThu).length ? q(SQL_COC_TRA_HET) : [],
    q(SQL_LOAI_TC, [fTra.don]),
  ]);
  const daHoan = new Set(hoan.map((o) => o.k));
  const daGhi = new Set(moiTatCa.map((n) => n.id));
  const cuDaGhi = new Set(moiTatCa.flatMap((n) => maDonCu(n.note, n.id)));
  const tuNhan = tuNhanDoi(ungVien
    .filter((x) => x.tinh && !daHoan.has(x.k) && !daGhi.has(x.id) && !cuDaGhi.has(x.cu)));
  const moi = moiTatCa.filter((x) => x.tinh && !daHoan.has(x.k));
  for (const o of moiTatCa) if (daHoan.has(o.k)) o.tinh = false;
  const ma = [...new Set(moiTatCa.flatMap((n) => maDonCu(n.note, n.id)))];
  const SQL_PHIEU = `WITH p AS (
         SELECT split_part(ma_phieu,'-R',1) AS id, upper(btrim(sku)) AS sku, sum(qty) AS qty
         FROM vietnam.fact_stock_move WHERE loai = 'khach_tra' AND split_part(ma_phieu,'-R',1) = ANY($1) GROUP BY 1,2
       ), d AS (
         SELECT o.order_name AS id, upper(btrim(ol.sku)) AS sku, sum(ol.line_amount) AS tien, sum(coalesce(ol.quantity_goc, ol.quantity)) AS qty
         FROM vietnam.fact_order o JOIN vietnam.fact_order_line ol USING (order_key)
         WHERE o.order_name = ANY($1) GROUP BY 1,2
       )
       SELECT p.id, sum(least(1, p.qty / nullif(d.qty,0)) * d.tien)::float AS tien
       FROM p JOIN d USING (id, sku) GROUP BY 1`;
  const dsCu = await q(`SELECT ${cot} FROM vietnam.fact_order o WHERE o.order_name = ANY($1)`, [ma]);
  // Mã đơn có thể trùng: ưu tiên đơn đang được tính và có tiền.
  const cu = new Map();
  for (const o of dsCu) {
    if (daHoan.has(o.k)) o.tinh = false;
    const c = cu.get(o.id);
    if (!c || (!c.tinh && o.tinh) || (c.tinh === o.tinh && o.tien > c.tien)) cu.set(o.id, o);
  }
  const thieu = tinhTru(moi, cu, new Map()).canhBao.map((x) => x.k); // ghi chú thiếu / sai mã đơn cũ
  // Đơn gần nhất trước đó của cùng khách, có phiếu trả hàng (khách lẻ dùng chung mã khách thì bỏ qua).
  const dsKhach = !thieu.length ? [] : await q(`SELECT n.order_key::text AS moi, ${cot} FROM vietnam.fact_order n
       JOIN LATERAL (
         SELECT c.* FROM vietnam.fact_order c
         WHERE c.customer_key = n.customer_key AND c.order_key <> n.order_key AND c.ordered_at < n.ordered_at
           AND c.date_key >= n.date_key - ${NGAY_TOI_DA} AND coalesce(c.subtotal_price,0) > 0
           AND EXISTS (SELECT 1 FROM vietnam.fact_stock_move s WHERE s.loai = 'khach_tra' AND split_part(s.ma_phieu,'-R',1) = c.order_name)
         ORDER BY c.ordered_at DESC LIMIT 1
       ) o ON true
       WHERE n.order_key = ANY($1::bigint[])
         AND (SELECT count(*) FROM vietnam.fact_order z WHERE z.customer_key = n.customer_key) <= 20`, [thieu]);
  for (const o of dsKhach) if (daHoan.has(o.k)) o.tinh = false;
  const dsPhieu = await q(SQL_PHIEU, [[...new Set([...ma, ...dsKhach.map((o) => o.id)])]]);
  const phieu = new Map(dsPhieu.filter((p) => p.tien > 0).map((p) => [p.id, p.tien]));
  const cungKhach = new Map(dsKhach.map((o) => [o.moi, o]));
  const kq = tinhTru(moi, cu, phieu, cungKhach);
  // Đơn tự nhận tính riêng, chỉ đưa vào truChot: kq.tru và kq.chiTiet dùng cho cả xuất và thành công nên không được thêm vào.
  const maTuNhan = [...new Set(tuNhan.map((x) => x.cu))];
  const cuTuNhan = !maTuNhan.length ? [] : (await q(`SELECT ${cot} FROM vietnam.fact_order o WHERE o.order_name = ANY($1)`, [maTuNhan])).filter((o) => o.tinh && !daHoan.has(o.k));
  const phieuTuNhan = !maTuNhan.length ? [] : await q(SQL_PHIEU, [maTuNhan]);
  const cocCua = new Map(tuNhan.map((x) => [x.k, x.coc]));
  kq.tuNhan = tinhTru(tuNhan.map((x) => ({ ...x, note: `đổi hàng ${x.cu}` })), new Map(cuTuNhan.map((o) => [o.id, o])),
    new Map(phieuTuNhan.filter((p) => p.tien > 0).map((p) => [p.id, p.tien]))).chiTiet.map((x) => ({ ...x, coc: cocCua.get(x.moi_k) }));
  kq.coc = [];
  for (const o of dsCoc) {
    if (!(o.k in daThu)) continue;
    const bo = Math.max(kq.tru.get(o.k) || 0, o.tien - daThu[o.k]); // đơn đổi đã trừ nhiều hơn thì giữ
    if (bo > 0) kq.tru.set(o.k, bo);
    kq.coc.push({ k: o.k, id: o.id, tien: o.tien, da_thu: daThu[o.k], bo });
  }
  const coTra = new Set(dsLoai.map((x) => x.k)); // có trả hàng: đơn đổi được tính đủ
  kq.truChot = tinhTruChot(moiTatCa, cu, phieu, cungKhach, [...kq.chiTiet, ...kq.tuNhan], coTra);
  const coPhieuTra = new Set(fTra.phieu.map((p) => p[0]));
  const loaiTc = new Set(dsLoai.filter((x) => !coPhieuTra.has(x.k)).map((x) => x.k));
  const daTru = new Set([...loaiTc, ...fTra.phieu.filter((p) => p[1]).map((p) => p[0])]); // đơn cũ đã bỏ hoặc đã trừ hàng trả
  const buTc = new Map();
  for (const x of kq.chiTiet) {
    if (x.da_tra_don_cu && (!x.cu_tc || daTru.has(x.cu_k))) buTc.set(x.moi_k, (buTc.get(x.moi_k) || 0) + x.tru);
  }
  const dsTra = dsLoai.filter((x) => !loaiTc.has(x.k));
  // Phần đổi hàng đã trừ thẳng vào đơn cũ mà đơn cũ có phiếu trả riêng thì cộng lại, không là trừ hai lần.
  const coTc = new Set(dsTra.map((x) => x.k));
  for (const x of kq.chiTiet) if (!x.da_tra_don_cu && coTc.has(x.cu_k) && daTru.has(x.cu_k)) buTc.set(x.cu_k, (buTc.get(x.cu_k) || 0) + x.tru);
  // Khách mới cọc rồi trả hết: thành công tính đủ lúc giao, trừ đủ lúc trả.
  for (const x of kq.coc) if (coTc.has(x.k) && daTru.has(x.k)) buTc.set(x.k, kq.tru.get(x.k) || 0);
  kq.tra = await lapDongTra(q, dsTra, fTra.phieu, new Map(dsTra.map((x) => [x.k, Math.max(0, x.tien - (kq.tru.get(x.k) || 0)) + (buTc.get(x.k) || 0)])));
  const ngayTc = new Map(dsTra.map((x) => [x.k, x.tc]));
  const kTc = [...new Set([...loaiTc, ...buTc.keys()])];
  kq.loaiTc = loaiTc;
  kq.buTc = buTc;
  const keys = [...kq.tru.keys()];
  const tong = new Map((await q('SELECT order_key::text AS k, sum(line_amount)::float AS t FROM vietnam.fact_order_line WHERE order_key = ANY($1::bigint[]) GROUP BY 1', [keys])).map((x) => [x.k, x.t]));
  const so = (v) => Math.round(v * 100) / 100;
  const doiTuong = (ds, f) => `'{${ds.map((k) => `"${k}":${f(k)}`).join(',')}}'::jsonb`;
  kq.sql = `(SELECT unnest('{${keys.join(',')}}'::text[]) AS k, unnest('{${keys.map((k) => so(kq.tru.get(k))).join(',')}}'::numeric[]) AS tru, unnest('{${keys
    .map((k) => (tong.get(k) > 0 ? Math.min(1, kq.tru.get(k) / tong.get(k)) : 0).toFixed(8)).join(',')}}'::numeric[]) AS ty_le)`;
  const ngayHoan = new Map(hoan.map((o) => [o.k, o.ngay_hoan]));
  // Tra theo mã đơn (jsonb) thay cho ghép bảng: database đoán sai số dòng của danh sách nên từng so mọi cặp, rất chậm.
  kq.tra1 = {
    tru: doiTuong(keys, (k) => so(kq.tru.get(k))),
    chot: doiTuong([...kq.truChot.keys()], (k) => so(kq.truChot.get(k))),
    hoan: doiTuong(hoan.map((o) => o.k), (k) => { const d = ngayHoan.get(k); return d ? `"${d}"` : 'null'; }),
  };
  const coTyLe = keys.filter((k) => tong.get(k) > 0 && kq.tru.get(k) > 0);
  kq.sqlTyLe = `(SELECT unnest('{${coTyLe.join(',')}}'::bigint[]) AS k, unnest('{${coTyLe
    .map((k) => Math.min(1, kq.tru.get(k) / tong.get(k)).toFixed(8)).join(',')}}'::numeric[]) AS ty_le)`;
  kq.hoan = hoan;
  /** Chỉ lấy phiếu trả và đơn trả hết trong khoảng ngày của câu truy vấn, không thì câu quá dài. */
  kq.theoNgay = ([tu, den]) => {
    const trong = (d) => d >= tu && d <= den;
    const het = [...kq.tra.traHet].filter((k) => trong(ngayTc.get(k)));
    const don = kq.tra.don.filter((x) => trong(x.ngay));
    const ma = new Set(don.map((x) => x.id));
    const tc = [...new Set([...kTc, ...het])];
    return { tc: { loai: doiTuong(tc.filter((k) => loaiTc.has(k)), () => 1), bu: doiTuong(tc.filter((k) => buTc.get(k)), (k) => so(buTc.get(k))),
      het: doiTuong(tc.filter((k) => kq.tra.traHet.has(k)), () => 1) }, tra: sqlDongTra({ don, dong: kq.tra.dong.filter((x) => ma.has(x.id)) }) };
  };
  return kq;
}

/** Ba bảng ảo của phiếu trả: đơn âm, dòng hàng, tỷ lệ tiền hàng (như mv_order_dt_clean). */
function sqlDongTra(tra) {
  const chu = (v) => (v == null ? 'NULL' : '"' + String(v).replace(/["\\]/g, '\\$&').replace(/'/g, "''") + '"');
  const mang = (ds, f, kieu) => `unnest('{${ds.map(f).join(',')}}'::${kieu}[])`;
  const so = (v) => Math.round(v * 100) / 100;
  return {
    don: `(SELECT ${mang(tra.don, (x) => chu(x.id), 'text')} AS id, ${mang(tra.don, (x) => x.k, 'text')} AS k, ${mang(tra.don, (x) => x.ngay, 'date')} AS ngay, ${mang(tra.don, (x) => so(x.tien), 'numeric')} AS tien)`,
    dong: `(SELECT ${mang(tra.dong, (x) => chu(x.id), 'text')} AS id, ${mang(tra.dong, (x) => chu(x.spu), 'text')} AS spu, ${mang(tra.dong, (x) => chu(x.sku), 'text')} AS sku, ${mang(tra.dong, (x) => x.sl, 'numeric')} AS sl, ${mang(tra.dong, (x) => so(x.sl > 0 ? x.tien / x.sl : 0), 'numeric')} AS gia)`,
    tyLe: `(SELECT ${mang(tra.don, (x) => chu(x.id), 'text')} AS order_id, ${mang(tra.don, (x) => so(x.tong), 'float8')} AS rev_all, ${mang(tra.don, (x) => so(x.ok), 'float8')} AS rev_ok)`,
  };
}

/** Ngày sớm nhất và muộn nhất có trong câu truy vấn; không có ngày nào thì lấy hết. */
function khoangNgay(sql, params) {
  const ds = [...(params || []).map((p) => (p instanceof Date ? p.toISOString().slice(0, 10) : String(p))).filter((p) => /^\d{4}-\d\d-\d\d/.test(p)).map((p) => p.slice(0, 10)),
    ...(sql.match(/'\d{4}-\d\d-\d\d'/g) || []).map((x) => x.slice(1, 11))].sort();
  return ds.length > 1 ? [ds[0], ds[ds.length - 1]] : ['0000-00-00', '9999-12-31'];
}

/** Chưa ai nạp gì mới thì danh sách đang có vẫn đúng, khỏi đọc lại (đọc mất vài giây). Gọi require muộn vì phienBanDuLieu cần db.js. */
const conMoi = (at) => Date.now() - at < TTL || (Date.now() - at < 6 * 3_600_000 && require('./phienBanDuLieu').conDung(at));

const luuTheo = {}; // thị trường → { at, kq }
const docTheo = {};
async function layDonDoi(q, tt = 'vietnam') {
  const luu = luuTheo[tt];
  if (luu && conMoi(luu.at)) return luu.kq;
  if (!docTheo[tt]) {
    docTheo[tt] = docDonDoi(q)
      .then((kq) => { luuTheo[tt] = { at: Date.now(), kq }; return kq; })
      .finally(() => { docTheo[tt] = null; });
  }
  // Vừa hết hạn: trả bản đang có, nạp bản mới ở phía sau để người mở trang không phải đợi.
  if (luu && Date.now() - luu.at < 2 * TTL) {
    docTheo[tt].catch((e) => console.warn('[don-doi] nạp lại lỗi:', e.message));
    return luu.kq;
  }
  try {
    return await docTheo[tt];
  } catch (e) {
    if (luu) { console.warn('[don-doi] đọc lỗi, dùng bản trước:', e.message); return luu.kq; }
    throw e; // không có số đơn đổi thì báo lỗi, không lặng lẽ trả doanh thu sai
  }
}

const RE_DON = /(?:"vietnam"|\bvietnam)\.(?:"fact_don_hang_moi_nhat"|fact_don_hang_moi_nhat\b)/g;
const RE_DT = /(?:"vietnam"|\bvietnam)\.(?:"fact_doanh_thu_moi_nhat"|fact_doanh_thu_moi_nhat\b)/g;
const RE_CT = /(?:"vietnam"|\bvietnam)\.(?:"fact_don_hang_ct_moi_nhat"|fact_don_hang_ct_moi_nhat\b)/g;
const RE_TY_LE = /(?:"vietnam"|\bvietnam)\.(?:"mv_order_dt_clean"|mv_order_dt_clean\b)/g;
const RE_TAM = /(?:"vietnam"|\bvietnam)\.(?:"don_doi_tam"|don_doi_tam\b)/g; // bảng ảo (k, tru, ty_le) cho câu tính thẳng từ dòng đơn
const RE_COT_DON = /\btien_goc\b|\bdem_don\b|\.tong_tien\b|tong_sau_giam|trang_thai_ten|ngay_hoan|ngay_thanh_cong/;
const co = (re, s) => { re.lastIndex = 0; return re.test(s); };

const canApDung = (sql) => co(RE_TAM, sql) || (co(RE_DON, sql) && RE_COT_DON.test(sql)) || (co(RE_DT, sql) && /revenue/.test(sql));

/** Đơn sàn khách tự đặt rồi hủy khi chưa xuất kho (thường trong vài phút): không phải đơn chốt. */
const SAN_HUY = "(m_.kenh IN ('tiktokshop','shopee','lazada','tiki') AND m_.trang_thai_ten IN ('canceled','returned') AND m_.ngay_xuat IS NULL AND m_.ngay_huy IS NOT NULL)";

// dd_: một dòng, mỗi cột là một danh sách {mã đơn: giá trị}; cả câu chỉ gửi mỗi danh sách một lần.
const o_ = (cot) => `(SELECT ${cot} FROM dd_)`;
const so_ = (cot) => `coalesce((${o_(cot)} ->> m_.system_id)::numeric, 0)`;
const co_ = (cot) => `coalesce(${o_(cot)} ? m_.system_id, false)`;

/** Phí ship khách trả: Việt Nam và Đồ da tính vào DT xuất và thành công như kế toán, DT chốt (tien_goc) không tính (chốt 29/12/2026). Trong view: tong_tien là tiền hàng, tong_sau_giam là tiền hàng + ship. */
const SHIP = 'greatest(m_.tong_sau_giam - m_.tong_tien, 0)';

const COT_DON = {
  tong_tien: `m_.tong_tien + ${SHIP} AS tong_tien`,
  tong_sau_giam: `greatest(m_.tong_tien - ${so_('tru')}, 0) + ${SHIP} AS tong_sau_giam`,
  trang_thai_ten: `CASE WHEN ${co_('hoan')} THEN 'returned' WHEN m_.trang_thai_ten = 'returned' AND m_.ngay_xuat IS NULL AND m_.ngay_huy IS NOT NULL THEN 'canceled' ELSE m_.trang_thai_ten END AS trang_thai_ten`,
  ngay_thanh_cong: `CASE WHEN ${co_('loai')} THEN NULL ELSE m_.ngay_thanh_cong END AS ngay_thanh_cong`,
  ngay_hoan: `coalesce(m_.ngay_hoan, (${o_('hoan')} ->> m_.system_id)::date) AS ngay_hoan`,
};

// Dòng đơn âm của phiếu trả: tiền chốt / xuất bằng 0, không đếm đơn, không có ngày xuất nên không lọt vào chốt / xuất.
const COT_TRA = {
  order_id: 'r_.id', trang_thai_ten: "'delivered'", tong_tien: '0::numeric', tong_giam: '0::numeric', tong_sau_giam: '-r_.tien', so_luong: '0::numeric',
  ngay_xuat: 'NULL::date', ngay_thanh_cong: 'r_.ngay', ngay_huy: 'NULL::date', ngay_hoan: 'NULL::date', ngay_hoan_1p: 'NULL::date',
};
const COT_CT = ['lan_tai', 'ngay', 'order_id', 'line_no', 'kho', 'sku', 'spu_key', 'ten_san_pham', 'size', 'so_luong', 'gia_niem_yet', 'gia_niem_yet_goc',
  'gia_von_tb', 'giam_moi_sp', 'giam_theo_phan_tram', 'tong_giam_dong', 'so_luong_tra', 'is_bonus'];
const COT_CT_TRA = { order_id: 'r_.id', sku: 'r_.sku', spu_key: 'r_.spu', so_luong: 'r_.sl', gia_niem_yet: 'r_.gia', tong_giam_dong: '0' };

const TC_TU = '/*tc*/';
const TC_DEN = '/*het tc*/';

const themWith = (s, phan) => (/^\s*WITH\s/i.test(s) ? s.replace(/^\s*WITH\s/i, () => `WITH ${phan}, `) : `WITH ${phan} ${s}`);

/** kq: kết quả layDonDoi, kh: kq.theoNgay(khoảng ngày). */
function thayBang(sql, kq, kh) {
  const bangTra = kh.tra;
  const cotGoc = /\b(tien_goc|dem_don)\b/.test(sql);
  const coDongTra = !!bangTra && /\bbu_tc\b/.test(sql); // chỉ câu tính tiền thành công mới có dòng trừ hàng trả
  const cotTc = /ngay_thanh_cong|bu_tc|dem_tc/.test(sql); // câu không hỏi về thành công thì khỏi ghép thêm bảng
  const lapDon = (themTra) => `(SELECT ${COT.map((c) => (c === 'ngay_thanh_cong' && !cotTc ? '' : COT_DON[c]) || 'm_.' + c).join(', ')}${cotTc ? `, ${so_('bu')} AS bu_tc, NOT ${co_('het')} AS dem_tc, false AS la_tra, m_.ngay_thanh_cong AS ngay_tc_goc, NOT ${co_('loai')} AS tc_giu` : ''}${cotGoc ? `, CASE WHEN ${SAN_HUY} THEN 0 ELSE greatest(m_.tong_tien - ${so_('chot')}, 0) END AS tien_goc, (NOT ${co_('chot')} AND NOT coalesce(${SAN_HUY}, false)) AS dem_don` : ''}
    FROM vietnam.mv_fact_don_hang m_${themTra ? `
    UNION ALL SELECT ${COT.map((c) => COT_TRA[c] || 'm_.' + c).join(', ')}, 0::numeric, false, true, r_.ngay, true${cotGoc ? ', 0::numeric, false' : ''}
    FROM tra_don_ r_ JOIN vietnam.mv_fact_don_hang m_ ON m_.system_id = r_.k` : ''})`;
  const dt = `(SELECT lan_tai, ngay, kho, sku, spu_key, size, don_chot, so_luong, order_revenue_vnd, revenue_truoc_hoan, doanh_thu_hoan FROM vietnam.fact_doanh_thu_moi_nhat
    UNION ALL
    SELECT l_.synced_at, l_.date_key, coalesce(k_.name,''), l_.sku, l_.spu, NULL::text, 0, 0::numeric, -l_.line_amount * x_.ty_le, -l_.line_amount * x_.ty_le, 0::numeric
    FROM dd_ty_le_ x_ JOIN vietnam.fact_order_line l_ ON l_.order_key = x_.k LEFT JOIN vietnam.dim_location k_ ON k_.location_key = l_.location_key
    WHERE NOT EXISTS (SELECT 1 FROM vietnam.kho_loai_tru t_ WHERE t_.kho = k_.name))`;
  let s = sql;
  if (/revenue/.test(s)) s = s.replace(RE_DT, () => dt);
  // Câu dài nhiều phần thì chỉ phần nằm giữa hai dấu TC_TU, TC_DEN ghép hàng trả, phần khác khỏi nặng thêm.
  // Đơn thường thì khỏi dò danh sách hàng trả và ngược lại (mã dòng trả luôn có «~TRA»).
  const chiaTra = (x) => x.replace(/\bcth\.order_id = (\w+)\.order_id/g, (m, o) => `${m} AND cth.cua_tra_ = (${o}.order_id LIKE '%~TRA%')`);
  const ghepTra = (x) => chiaTra(x).replace(RE_DON, () => lapDon(true)).replace(RE_CT, () => `(SELECT ${COT_CT.join(', ')}, false AS cua_tra_ FROM vietnam.mv_fact_don_hang_ct UNION ALL SELECT ${COT_CT.map((c) => COT_CT_TRA[c] || 'NULL').join(', ')}, true FROM tra_dong_ r_)`)
      .replace(RE_TY_LE, () => `(SELECT order_id, rev_all, rev_ok FROM vietnam.mv_order_dt_clean UNION ALL SELECT order_id, rev_all, rev_ok FROM tra_ty_le_ r_)`);
  if (coDongTra) {
    s = s.includes(TC_TU) ? s.split(TC_TU).map((x, i) => {
      if (!i) return x;
      const [trong, ...ngoai] = x.split(TC_DEN);
      return ghepTra(trong) + ngoai.join(TC_DEN);
    }).join('') : ghepTra(s);
    s = themWith(s, `tra_don_ AS MATERIALIZED ${bangTra.don}, tra_dong_ AS MATERIALIZED ${bangTra.dong}, tra_ty_le_ AS MATERIALIZED ${bangTra.tyLe}`);
  }
  // Lọc theo ngày giao gốc và «không bị loại» (cùng nghĩa với ngay_thanh_cong) để database dùng được chỉ mục và ước đúng số đơn.
  s = s.replace(/(?<!FILTER \(WHERE )\b(\w+)\.ngay_thanh_cong (BETWEEN \$\d+::date AND \$\d+::date)/g, (x, t, k) => `(${t}.ngay_tc_goc ${k} AND ${t}.tc_giu)`);
  if (RE_COT_DON.test(s)) s = s.replace(RE_DON, () => lapDon(false));
  s = s.replace(RE_TAM, () => 'dd_tam_');
  const bang = { ...kq.tra1, ...kh.tc };
  const cot = Object.keys(bang).filter((c) => s.includes(o_(c)));
  const phan = [
    cot.length && `dd_ AS MATERIALIZED (SELECT ${cot.map((c) => `${bang[c]} AS ${c}`).join(', ')})`,
    /\bdd_ty_le_\b/.test(s) && `dd_ty_le_ AS MATERIALIZED ${kq.sqlTyLe}`,
    /\bdd_tam_\b/.test(s) && `dd_tam_ AS MATERIALIZED ${kq.sql}`,
  ].filter(Boolean);
  return phan.length ? themWith(s, phan.join(', ')) : s;
}

module.exports = { canApDung, khoangNgay, thayBang, layDonDoi, tinhTru, tuNhanDoi, tienCocGhiChu, tinhTruChot, maDonCu, SQL_COC_TRA_HET, FILE_COC, FILE_TRA };
