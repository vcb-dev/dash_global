/**
 * Hai kho Sapo giữ hàng cho Global: «Global Vat» và «Kho Global No Vat». Chỉ đọc từ schema vietnam.
 *
 * Hàng ở đây chưa chuyển sang Thái / Nhật nên POS không thấy. Tồn hai kho này vẫn tính bên Việt Nam, không cộng
 * vào Global; file này chỉ cho biết mỗi mã đang có bao nhiêu ở đây để trang Hành động báo chuyển kho. Bỏ hộp, nước rửa, dịch vụ.
 */
const { dbQuery } = require('./db');

const KHO_VAT = 'Global Vat';
const KHO_KHONG_VAT = 'Kho Global No Vat';

/** Tồn 2 kho tại ngày `asOf`; ngày đó chưa nạp Sapo thì lấy ngày gần nhất trước đó. */
async function tonKhoSapoGlobal(asOf) {
  const { rows } = await dbQuery(
    `WITH n AS (
       SELECT max(ngay) AS ngay FROM vietnam.fact_ton_kho_moi_nhat WHERE ngay <= $1::date AND kho = $2
     )
     SELECT n.ngay::text AS ngay, t.spu_key, coalesce(g.ten_san_pham, v.ten_san_pham) AS ten_san_pham,
            coalesce(g.chung_loai, v.chung_loai) AS chung_loai,
            coalesce(nullif(btrim(g.ma_cu_moi), ''), 'Mã cũ') AS ma_cu_moi,
            coalesce(sum(t.inventory_qty) FILTER (WHERE t.kho = $2), 0)::float AS vat,
            coalesce(sum(t.inventory_qty) FILTER (WHERE t.kho = $3), 0)::float AS khong_vat,
            sum(t.inventory_qty)::float AS sl,
            sum(t.inventory_value)::float AS gt
     FROM n
     JOIN vietnam.fact_ton_kho_moi_nhat t ON t.ngay = n.ngay AND t.kho IN ($2, $3)
     LEFT JOIN global.dim_spu g ON g.spu_key = t.spu_key
     LEFT JOIN vietnam.dim_spu v ON v.spu_key = t.spu_key
     WHERE coalesce(g.loai_ma, v.loai_ma, 'Sản phẩm') = 'Sản phẩm'
       AND coalesce(g.chung_loai, v.chung_loai, '') <> 'Các sản phẩm khác'
     GROUP BY 1, 2, 3, 4, 5
     HAVING coalesce(sum(t.inventory_qty) FILTER (WHERE t.kho = $2), 0) <> 0
         OR coalesce(sum(t.inventory_qty) FILTER (WHERE t.kho = $3), 0) <> 0
     ORDER BY sl DESC, t.spu_key`,
    [asOf, KHO_VAT, KHO_KHONG_VAT]
  );
  return { ngay: rows[0]?.ngay || null, rows };
}

module.exports = { tonKhoSapoGlobal };
