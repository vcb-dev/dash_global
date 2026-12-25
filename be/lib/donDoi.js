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
 * Phí ship không phải doanh thu: dùng tong_tien (tiền hàng sau giảm) thay cho tong_sau_giam (gồm ship).
 *
 * Chỉ ĐỌC database. db.js gọi apDung() cho mọi truy vấn nên mọi trang đều dùng chung một cách tính.
 */
const TTL = 10 * 60 * 1000;
const NGAY_TOI_DA = 150; // đơn cũ cách đơn đổi xa hơn mức này mà khác khách thì coi là ghi sai mã
const NOTE_DOI = '(đơn|hàng|lên|size|mẫu)[[:space:]]+đổi|đổi+[[:space:]]*(hàng|size|sang|đơn|cho|từ|mẫu|hoá|hóa|mã|hd|hđ|HK)|khách[[:space:]]+đổi';
// Không ghi chữ «đổi» nhưng có nhắc mã đơn cũ: «gửi lại đơn HK121642», «Đơn cũ: HK125432». Chỉ tính khi tìm ra đơn cũ.
const NOTE_GUI_LAI = '(đơn[[:space:]]+cũ|(gửi|lên|làm)[[:space:]]+lại).*HK[[:space:]]?[0-9]{5,6}';
const COT = ['lan_tai', 'ngay', 'order_id', 'system_id', 'kho', 'trang_thai', 'trang_thai_ten', 'customer_id', 'customer_code',
  'bill_phone', 'bill_name', 'kenh', 'ads_source', 'nv_ban', 'nv_tao', 'tong_tien', 'tong_giam', 'tong_sau_giam', 'so_luong',
  'is_livestream', 'ly_do_tra', 'inserted_at', 'ngay_xuat', 'ngay_thanh_cong', 'ngay_huy', 'ngay_hoan', 'ngay_hoan_1p', 'shipping_province'];

/** Mã đơn cũ trong ghi chú; bỏ đoạn «đi cùng / gửi cùng đơn HK…» vì đó là đơn gửi chung. */
function maDonCu(note, tuMa) {
  const s = String(note || '').normalize('NFC').replace(/(đi|gửi|giao|ship)\s+(cùng|chung|kèm)[^,.;\n]*/gi, ' ');
  return [...new Set((s.match(/HK\s?\d{5,6}(?!\d)/gi) || []).map((x) => x.replace(/\s/g, '').toUpperCase()))].filter((x) => x !== tuMa);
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
      chiTiet.push({ moi: n.id, ngay: n.ngay, tien_moi: n.tien, cu: o.id, ngay_cu: o.ngay, tien_cu: o.tien, da_tra_don_cu: daTra, co_phieu: coPhieu, do_theo_khach: doTheoKhach, tru: t });
    }
    n.tinh_lai = n.tien - truMoi;
  }
  return { tru, chiTiet, canhBao };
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

async function docDonDoi(q) {
  const hoan = await q(SQL_DA_TRA_HET);
  const daHoan = new Set(hoan.map((o) => o.k));
  const cot = `o.order_key::text AS k, o.order_name AS id, o.date_key::text AS ngay, extract(epoch FROM o.ordered_at)::float AS luc,
    coalesce(o.subtotal_price,0)::float AS tien, o.financial_status AS fs, o.customer_key::text AS khach,
    (o.cancelled_at IS NULL AND coalesce(o.financial_status,'') <> 'refunded'
      AND NOT EXISTS (SELECT 1 FROM vietnam.dim_location l JOIN vietnam.kho_loai_tru x ON x.kho = l.name WHERE l.location_key = o.location_key)) AS tinh`;
  const moi = (await q(`SELECT ${cot}, o.note, normalize(o.note, NFC) ~* '${NOTE_DOI}' AS co_doi FROM vietnam.fact_order o
    WHERE normalize(o.note, NFC) ~* '${NOTE_DOI}|${NOTE_GUI_LAI}'`)).filter((x) => x.tinh && !daHoan.has(x.k));
  const ma = [...new Set(moi.flatMap((n) => maDonCu(n.note, n.id)))];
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
  const kq = tinhTru(moi, cu, new Map(dsPhieu.filter((p) => p.tien > 0).map((p) => [p.id, p.tien])),
    new Map(dsKhach.map((o) => [o.moi, o])));
  const keys = [...kq.tru.keys()];
  const tong = new Map((await q('SELECT order_key::text AS k, sum(line_amount)::float AS t FROM vietnam.fact_order_line WHERE order_key = ANY($1::bigint[]) GROUP BY 1', [keys])).map((x) => [x.k, x.t]));
  const so = (v) => Math.round(v * 100) / 100;
  kq.sql = `(SELECT unnest('{${keys.join(',')}}'::text[]) AS k, unnest('{${keys.map((k) => so(kq.tru.get(k))).join(',')}}'::numeric[]) AS tru, unnest('{${keys
    .map((k) => (tong.get(k) > 0 ? Math.min(1, kq.tru.get(k) / tong.get(k)) : 0).toFixed(8)).join(',')}}'::numeric[]) AS ty_le)`;
  kq.hoan = hoan;
  kq.sqlHoan = `(SELECT unnest('{${hoan.map((o) => o.k).join(',')}}'::text[]) AS k, unnest('{${hoan.map((o) => o.ngay_hoan || 'NULL').join(',')}}'::date[]) AS ngay_hoan)`;
  return kq;
}

let luu = null; // { at, kq }
let dangDoc = null;
async function layDonDoi(q) {
  if (luu && Date.now() - luu.at < TTL) return luu.kq;
  if (!dangDoc) {
    dangDoc = docDonDoi(q)
      .then((kq) => { luu = { at: Date.now(), kq }; return kq; })
      .finally(() => { dangDoc = null; });
  }
  try {
    return await dangDoc;
  } catch (e) {
    if (luu) { console.warn('[don-doi] đọc lỗi, dùng bản trước:', e.message); return luu.kq; }
    throw e; // không có số đơn đổi thì báo lỗi, không lặng lẽ trả doanh thu sai
  }
}

const RE_DON = /(?:"vietnam"|\bvietnam)\.(?:"fact_don_hang_moi_nhat"|fact_don_hang_moi_nhat\b)/g;
const RE_DT = /(?:"vietnam"|\bvietnam)\.(?:"fact_doanh_thu_moi_nhat"|fact_doanh_thu_moi_nhat\b)/g;
const RE_TAM = /(?:"vietnam"|\bvietnam)\.(?:"don_doi_tam"|don_doi_tam\b)/g; // bảng ảo (k, tru, ty_le) cho câu tính thẳng từ dòng đơn
const RE_COT_DON = /tong_sau_giam|trang_thai_ten|ngay_hoan/;
const co = (re, s) => { re.lastIndex = 0; return re.test(s); };

const canApDung = (sql) => co(RE_TAM, sql) || (co(RE_DON, sql) && RE_COT_DON.test(sql)) || (co(RE_DT, sql) && /revenue/.test(sql));

const COT_DON = {
  tong_sau_giam: 'greatest(m_.tong_tien - coalesce(x_.tru,0), 0) AS tong_sau_giam',
  trang_thai_ten: "CASE WHEN h_.k IS NOT NULL THEN 'returned' ELSE m_.trang_thai_ten END AS trang_thai_ten",
  ngay_hoan: 'coalesce(m_.ngay_hoan, h_.ngay_hoan) AS ngay_hoan',
};

function thayBang(sql, bang, bangHoan) {
  const don = `(SELECT ${COT.map((c) => COT_DON[c] || 'm_.' + c).join(', ')}
    FROM vietnam.mv_fact_don_hang m_ LEFT JOIN ${bang} x_ ON x_.k = m_.system_id LEFT JOIN ${bangHoan} h_ ON h_.k = m_.system_id)`;
  const dt = `(SELECT lan_tai, ngay, kho, sku, spu_key, size, don_chot, so_luong, order_revenue_vnd, revenue_truoc_hoan, doanh_thu_hoan FROM vietnam.fact_doanh_thu_moi_nhat
    UNION ALL
    SELECT l_.synced_at, l_.date_key, coalesce(k_.name,''), l_.sku, l_.spu, NULL::text, 0, 0::numeric, -l_.line_amount * x_.ty_le, -l_.line_amount * x_.ty_le, 0::numeric
    FROM ${bang} x_ JOIN vietnam.fact_order_line l_ ON l_.order_key = x_.k::bigint LEFT JOIN vietnam.dim_location k_ ON k_.location_key = l_.location_key
    WHERE x_.ty_le > 0 AND NOT EXISTS (SELECT 1 FROM vietnam.kho_loai_tru t_ WHERE t_.kho = k_.name))`;
  let s = sql;
  if (/revenue/.test(s)) s = s.replace(RE_DT, () => dt);
  if (RE_COT_DON.test(s)) s = s.replace(RE_DON, () => don);
  return s.replace(RE_TAM, () => bang);
}

module.exports = { canApDung, thayBang, layDonDoi, tinhTru, maDonCu };
