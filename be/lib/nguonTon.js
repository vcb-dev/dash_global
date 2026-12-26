/**
 * Nguồn tồn theo ngày của từng thị trường.
 *
 * Hai kho Sapo «Global Vat» và «Kho Global No Vat» giữ hàng cho Global nên tính cho Global, không tính cho Việt Nam.
 * Chỉ đổi lúc đọc: bảng vietnam giữ nguyên. Hai kho này chưa từng có đơn nên doanh thu hai bên không đổi.
 */
const { fq, currentSchema } = require('./db');

const SAPO_VAT = 'Global Vat';
const SAPO_KHONG_VAT = 'Kho Global No Vat';
const SQL_KHO_SAPO_GLOBAL = `('${SAPO_VAT}', '${SAPO_KHONG_VAT}')`;

/** Tên hai kho đó khi hiện bên Global. */
const KHO_GLOBAL_VAT = 'KHO GLOBAL CÓ VAT';
const KHO_GLOBAL_KHONG_VAT = 'KHO GLOBAL KHÔNG VAT';
const KHO_GLOBAL = [KHO_GLOBAL_VAT, KHO_GLOBAL_KHONG_VAT];
const KHO_GLOBAL_GOP = 'KHO GLOBAL (CẢ 2 KHO)';

/** Điều kiện bỏ hai kho đó khỏi số liệu Việt Nam. */
const sqlBoKhoGlobalVn = (col) => `coalesce(${col}, '') NOT IN ${SQL_KHO_SAPO_GLOBAL}`;

const COT_SAU = 'v.sku, v.spu_key, v.size, v.begin_qty, v.import_qty, v.sell_export_qty, v.inventory_qty, v.inventory_value';

/** Thay cho bảng tồn ở FROM / JOIN (luôn đặt bí danh phía sau). */
function nguonTon() {
  const goc = fq('fact_ton_kho_moi_nhat');
  if (currentSchema() !== 'global') return `(SELECT * FROM ${goc} k WHERE ${sqlBoKhoGlobalVn('k.kho')})`;
  const vn = 'vietnam.fact_ton_kho_moi_nhat';
  const kho = `CASE v.kho WHEN '${SAPO_VAT}' THEN '${KHO_GLOBAL_VAT}' ELSE '${KHO_GLOBAL_KHONG_VAT}' END`;
  // Theo ngày tồn của POS: Sapo nạp trước thì chưa lấy, Sapo nạp sau thì tạm dùng ngày Sapo mới nhất.
  return `(
        SELECT lan_tai, ngay, kho, sku, spu_key, size, begin_qty, import_qty, sell_export_qty, inventory_qty, inventory_value FROM ${goc}
        UNION ALL
        SELECT v.lan_tai, v.ngay, ${kho}, ${COT_SAU} FROM ${vn} v
        WHERE v.kho IN ${SQL_KHO_SAPO_GLOBAL} AND v.ngay <= (SELECT max(ngay) FROM ${goc})
        UNION ALL
        SELECT v.lan_tai, g.ngay, ${kho}, v.sku, v.spu_key, v.size, v.inventory_qty, 0, 0, v.inventory_qty, v.inventory_value
        FROM (SELECT DISTINCT ngay FROM ${goc} WHERE ngay > (SELECT max(ngay) FROM ${vn})) g
        JOIN ${vn} v ON v.ngay = (SELECT max(ngay) FROM ${vn}) AND v.kho IN ${SQL_KHO_SAPO_GLOBAL}
      )`;
}

/**
 * Số bán để xét phân khúc THEO TỪNG KHO bên Global: thêm một bản số bán cả Thái + Nhật cho nhóm kho Global,
 * vì kho đó không bán trực tiếp (không thêm thì mã đang bán chạy cũng thành tồn xấu).
 * Chỉ dùng khi nhóm theo kho; cộng tổng thì phải dùng bảng gốc để không đếm hai lần.
 */
function nguonBanTheoKho() {
  const goc = fq('fact_doanh_thu_moi_nhat');
  if (currentSchema() !== 'global') return goc;
  const cot = 'spu_key, ngay, so_luong, don_chot, order_revenue_vnd';
  return `(
        SELECT ${cot}, kho FROM ${goc}
        UNION ALL
        SELECT ${cot}, '${KHO_GLOBAL_VAT}' FROM ${goc}
        WHERE kho IN ('KHO THÁI LAN', 'KHO NHẬT BẢN', 'KHO NHẬT BẢN KHÔNG VAT')
      )`;
}

module.exports = {
  SAPO_VAT, SAPO_KHONG_VAT, KHO_GLOBAL, KHO_GLOBAL_VAT, KHO_GLOBAL_KHONG_VAT, KHO_GLOBAL_GOP,
  sqlBoKhoGlobalVn, nguonTon, nguonBanTheoKho,
};
