/**
 * DT chốt và DT xuất để nguyên giá trị ban đầu, không trừ đơn hủy / hoàn (chốt 28/12/2026); đơn đổi hàng chỉ tính 1 đơn (tiền và số đơn).
 * Phần hủy, hoàn, khách mất cọc chỉ trừ ở DT thành công. Số lượng bán và phân khúc vẫn bỏ đơn hủy / hoàn.
 *
 * View global.fact_doanh_thu_moi_nhat đã bỏ sẵn đơn hủy / hoàn và web đang dùng chung, nên không sửa view mà cộng thêm
 * các dòng đó ở đây: có tiền và số đơn, so_luong = 0 (số lượng gốc nằm ở so_luong_chot).
 */
const LINE = 'greatest(coalesce(ct.so_luong,0) * coalesce(ct.gia_niem_yet,0) - coalesce(ct.tong_giam_dong,0), 0)';
// Giống điều kiện dv_ok trong view.
const DV_OK = `(ct.spu_key = 'DỊCH VỤ XI VÀNG VÀNG TRANG SỨC' OR upper(coalesce(d.ten_san_pham,'')) = 'XIVANGVANG'
  OR (coalesce(d.phan_khuc,'') <> 'Dịch vụ/Đặt hàng' AND coalesce(d.loai_ma,'') <> 'Hộp/Phụ kiện'
    AND coalesce(d.loai_tru_doanh_thu, false) = false AND upper(coalesce(ct.spu_key,'')) <> 'C500391'
    AND coalesce(d.ten_san_pham,'') !~* 'b[oộ][[:space:]]*đo[[:space:]]*ni|bo[[:space:]]*do[[:space:]]*ni'))`;

const SQL_DT_CHOT_GLOBAL = `(
    SELECT v.ngay, v.kho, v.sku, v.spu_key, v.size, v.don_chot, v.so_luong, v.so_luong AS so_luong_chot, v.order_revenue_vnd
    FROM global.fact_doanh_thu_moi_nhat v
    UNION ALL
    SELECT h.ngay, h.kho, h.sku, h.spu_key, h.size, count(DISTINCT h.order_id)::int, 0::numeric, sum(h.sl), sum(h.tien)
    FROM (
      SELECT o.ngay, ct.kho, ct.sku, ct.spu_key, coalesce(nullif(btrim(ct.size),''),'(none)') AS size, o.order_id,
             coalesce(ct.so_luong,0) AS sl, ${DV_OK} AS dv_ok,
             coalesce(o.tong_sau_giam,0) * ${LINE} / nullif(sum(${LINE}) OVER (PARTITION BY o.order_id), 0) AS tien
      FROM global.fact_don_hang_moi_nhat o
      JOIN global.fact_don_hang_ct_moi_nhat ct ON ct.order_id = o.order_id
      LEFT JOIN global.dim_spu d ON d.spu_key = ct.spu_key
      WHERE o.trang_thai_ten IN ('canceled','returned')
    ) h
    WHERE h.dv_ok
    GROUP BY 1, 2, 3, 4, 5
    UNION ALL
    SELECT t.ngay, t.kho, t.sku, t.spu_key, t.size, -count(DISTINCT t.order_id)::int, 0::numeric, 0::numeric, -sum(t.tien)
    FROM (
      SELECT o.order_id, o.ngay, ct.kho, ct.sku, ct.spu_key, coalesce(nullif(btrim(ct.size),''),'(none)') AS size, ${DV_OK} AS dv_ok,
             x.tru * ${LINE} / nullif(sum(${LINE}) OVER (PARTITION BY o.order_id), 0) AS tien
      FROM global.don_doi_tam x
      JOIN global.fact_don_hang_moi_nhat o ON o.order_id = x.k
      JOIN global.fact_don_hang_ct_moi_nhat ct ON ct.order_id = o.order_id
      LEFT JOIN global.dim_spu d ON d.spu_key = ct.spu_key
    ) t
    WHERE t.dv_ok
    GROUP BY 1, 2, 3, 4, 5
  )`;

module.exports = { SQL_DT_CHOT_GLOBAL };
