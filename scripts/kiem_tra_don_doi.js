#!/usr/bin/env node
/**
 * Kiểm tra đơn đổi hàng Việt Nam (chỉ đọc). Chạy cuối run_all hoặc chạy tay:
 *   node scripts/kiem_tra_don_doi.js 2026-12-01 2026-12-24
 * 1. Thử công thức trên các ca mẫu đã chốt với người dùng.
 * 2. Tổng doanh thu trang đang hiện = tiền hàng − phần đơn đổi (không còn ship, không tính 2 lần).
 * 3. Liệt kê đơn cần hỏi sale: ghi «đổi» mà không tìm ra đơn cũ, và đơn có vẻ là đổi hàng nhưng không ghi chú.
 */
// Image chạy nạp tự động (Dockerfile.sync) chỉ có scripts/, không có be/lib: báo rõ là chưa kiểm tra, không làm hỏng lần nạp.
if (!require('fs').existsSync(require('path').join(__dirname, '..', 'be', 'lib', 'donDoi.js'))) {
  console.warn('[don-doi] BỎ QUA, CHƯA KIỂM TRA: không có be/lib. Chạy tay từ repo: node scripts/kiem_tra_don_doi.js');
  process.exit(0);
}
const { dbQuery } = require('../be/lib/db');
const { tinhTru, tuNhanDoi, tienCocGhiChu, layDonDoi } = require('../be/lib/donDoi');

const [from, to] = process.argv.slice(2).filter((a) => /^\d{4}-\d{2}-\d{2}$/.test(a));
const q = async (s, p) => (await dbQuery(s, p)).rows;
let loi = 0;
const kiem = (ten, thuc, dung) => {
  const ok = Math.abs(thuc - dung) < 1;
  if (!ok) loi += 1;
  console.log(`[don-doi] ${ok ? 'ĐÚNG' : 'SAI '} ${ten}: ${Math.round(thuc).toLocaleString('vi-VN')}${ok ? '' : ` (phải là ${dung.toLocaleString('vi-VN')})`}`);
};

function caMau() {
  const d = (id, tien, luc, fs = 'paid', tinh = true) => ({ k: id, id, tien, luc, fs, tinh, ngay: '' });
  const chay = (moi, cu, phieu = []) => {
    const { tru } = tinhTru(moi, new Map(cu.map((o) => [o.id, o])), new Map(phieu));
    return (o) => o.tien - (tru.get(o.id) || 0);
  };
  const cu = d('HK117166', 1950000, 1);
  let m = { ...d('HK124517', 1950000, 2), note: 'đơn đổi của HK117166, không thu thêm' };
  kiem('khách đã trả đơn cũ, đổi ngang giá', chay([m], [cu])(m), 0);
  m = { ...d('HK127869', 1850000, 2), note: 'đổi hàng tại shop, bù 100k tm HK125870-R1' };
  kiem('khách bù 100 nghìn', chay([m], [d('HK125870', 1750000, 1)])(m), 100000);
  m = { ...d('HK125870', 1750000, 2), note: 'đổi hàng tại shop, bù 570k tm. HK125861-R1' };
  kiem('chỉ trả lại 1 món trong đơn cũ', chay([m], [d('HK125861', 2830000, 1)], [['HK125861', 1180000]])(m), 570000);
  m = { ...d('HK128367', 2380000, 2), note: 'đổi hàng hóa đơn HK122687, thu 2tr280' };
  const chuaTra = d('HK122687', 2380000, 1, 'partially_paid');
  kiem('đơn cũ chưa trả đủ: đơn mới tính đủ', chay([m], [chuaTra])(m), 2380000);
  kiem('đơn cũ chưa trả đủ: đơn cũ không tính nữa', chay([m], [chuaTra])(chuaTra), 0);
  m = { ...d('HK100002', 1000000, 2), note: 'đổi hàng HK100001' };
  for (const [ghi, tien] of [['Cọc 1650k\nThu 0', 1650000], ['Cọc 1 triệu 600k\nThu 490k', 1600000], ['cod, cọc 2tr350k thu 1tr450k', 2350000], ['cọc 1tr5', 1500000], ['cọc 5.000k', 5000000], ['không cọc, thu cod 1.550k', 0]]) {
    kiem(`đọc tiền cọc «${ghi.replace('\n', ', ')}»`, tienCocGhiChu(ghi) || 0, tien);
  }
  const cap = (note, tien_cu) => tuNhanDoi([{ k: '1', id: 'HK123784', note, cu: 'HK119021', tien_cu, cach: 1 }]).length;
  kiem('quên ghi chú, cọc bằng giá đơn cũ: tự nhận là đổi', cap('Cọc 1650k\nThu 0', 1650000), 1);
  kiem('khách mua mới, chỉ cọc 100k: không tự nhận', cap('Cọc 100k\nThu 1500k', 1650000), 0);
  kiem('đơn cũ đã hoàn tiền: đơn mới tính đủ', chay([m], [d('HK100001', 1000000, 1, 'refunded', false)])(m), 1000000);
}

(async () => {
  caMau();
  const den = to || (await q('SELECT max(date_key)::text AS d FROM vietnam.fact_order'))[0].d;
  const tu = from || `${den.slice(0, 7)}-01`;
  const { tru, chiTiet, canhBao, hoan, tuNhan: tatCaTuNhan } = await layDonDoi(q);
  const daHoan = new Set(hoan.map((x) => x.k));
  const trong = (x) => x.ngay >= tu && x.ngay <= den;

  const [trang] = await q("SELECT sum(tong_sau_giam)::float AS t FROM vietnam.fact_don_hang_moi_nhat WHERE ngay BETWEEN $1::date AND $2::date AND trang_thai_ten NOT IN ('canceled','returned')", [tu, den]);
  const goc = await q(`SELECT o.order_key::text AS k, o.subtotal_price::float AS t, greatest(o.total_price - o.subtotal_price, 0)::float AS ship FROM vietnam.mv_fact_don_hang m JOIN vietnam.fact_order o ON o.order_key::text = m.system_id
    WHERE m.ngay BETWEEN $1::date AND $2::date AND m.trang_thai_ten NOT IN ('canceled','returned')`, [tu, den]);
  kiem(`doanh thu ${tu} → ${den}`, trang.t, goc.filter((o) => !daHoan.has(o.k)).reduce((s, o) => s + Math.max(0, o.t - (tru.get(o.k) || 0)) + o.ship, 0)); // cả phí ship, như kế toán
  const [rong] = await q(`SELECT coalesce(sum(o.tong_sau_giam),0)::float AS t FROM vietnam.fact_don_hang_moi_nhat o
    WHERE o.ngay BETWEEN $1::date AND $2::date AND o.trang_thai_ten NOT IN ('canceled','returned') AND o.tong_sau_giam > 0
      AND (SELECT sum(ct.so_luong) FROM vietnam.fact_don_hang_ct_moi_nhat ct WHERE ct.order_id = o.order_id) = 0`, [tu, den]);
  kiem('tiền của đơn không còn món nào', rong.t, 0);
  const hk = hoan.filter(trong);
  console.log(`[don-doi] ${hk.length} đơn đã trả hết hàng, chưa thu tiền: coi là đơn hoàn, bỏ ${Math.round(hk.reduce((s, x) => s + x.tien, 0)).toLocaleString('vi-VN')}đ`);

  const ky = chiTiet.filter(trong);
  console.log(`[don-doi] ${new Set(ky.map((x) => x.moi)).size} đơn đổi, đã bỏ ${Math.round(ky.reduce((s, x) => s + x.tru, 0)).toLocaleString('vi-VN')}đ tính trùng`);

  const tuNhan = tatCaTuNhan.filter(trong);
  if (tuNhan.length) console.log(`[don-doi] ${tuNhan.length} đơn sale quên ghi chú, dash tự nhận là đổi, chỉ bỏ ở DT chốt ${Math.round(tuNhan.reduce((s, x) => s + x.tru, 0)).toLocaleString('vi-VN')}đ:`);
  tuNhan.forEach((x) => console.log(`   ${x.ngay} ${x.moi} ${x.tien_moi.toLocaleString('vi-VN')}đ — đổi từ ${x.cu} (${x.tien_cu.toLocaleString('vi-VN')}đ), cọc ghi ${x.coc.toLocaleString('vi-VN')}đ, trừ ${x.tru.toLocaleString('vi-VN')}đ`));

  const daXet = [...new Set([...chiTiet, ...tatCaTuNhan].flatMap((x) => [x.moi]).concat(canhBao.map((x) => x.id)))];
  // Đơn cũ đã trả tiền, có phiếu trả hàng, chưa hoàn tiền; cùng khách có đơn mới quanh ngày trả ±10 ngày mà không ghi «đổi».
  const nghi = await q(`WITH p AS MATERIALIZED (
      SELECT split_part(ma_phieu,'-R',1) AS id, min(ngay) AS ngay FROM vietnam.fact_stock_move
      WHERE loai = 'khach_tra' AND ma_phieu LIKE 'HK%' AND ngay >= $1::date - 10 AND ngay <= $2::date + 10 GROUP BY 1)
    SELECT n.order_name AS id, n.date_key::text AS ngay, n.subtotal_price::float AS tien, c.order_name AS cu, c.subtotal_price::float AS tien_cu, p.ngay::text AS ngay_tra
    FROM p JOIN vietnam.fact_order c ON c.order_name = p.id
    JOIN vietnam.fact_order n ON n.customer_key = c.customer_key AND n.ordered_at > c.ordered_at AND n.date_key BETWEEN p.ngay - 10 AND p.ngay + 10
    WHERE n.date_key BETWEEN $1::date AND $2::date AND c.financial_status = 'paid' AND c.cancelled_at IS NULL
      AND n.cancelled_at IS NULL AND n.financial_status <> 'refunded' AND n.subtotal_price > 0 AND c.subtotal_price > 0
      AND NOT EXISTS (SELECT 1 FROM vietnam.dim_location l JOIN vietnam.kho_loai_tru x ON x.kho = l.name WHERE l.location_key = n.location_key)
      AND n.order_name <> ALL($3) AND c.order_name <> ALL($4)
      AND (SELECT count(*) FROM vietnam.fact_order z WHERE z.customer_key = n.customer_key) <= 20
    ORDER BY n.date_key`, [tu, den, daXet, [...new Set([...chiTiet, ...tatCaTuNhan].map((x) => x.cu))]]);
  const hoi = canhBao.filter(trong);
  if (hoi.length) console.log(`[don-doi] ⚠ ${hoi.length} đơn ghi «đổi» nhưng không tìm ra đơn cũ (đang tính đủ tiền):`);
  hoi.forEach((x) => console.log(`   ${x.ngay} ${x.id} ${x.tien.toLocaleString('vi-VN')}đ — ${x.ly_do}`));
  if (nghi.length) console.log(`[don-doi] ⚠ ${nghi.length} đơn có vẻ là đổi hàng nhưng không ghi chú (đang tính đủ tiền):`);
  nghi.forEach((x) => console.log(`   ${x.ngay} ${x.id} ${x.tien.toLocaleString('vi-VN')}đ — cùng khách với ${x.cu} (${x.tien_cu.toLocaleString('vi-VN')}đ, trả hàng ${x.ngay_tra})`));
  process.exit(loi ? 1 : 0);
})().catch((e) => { console.error('[don-doi]', e.message); process.exit(1); });
