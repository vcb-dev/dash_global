/** Điện thoại: ô KPI bỏ dòng «cùng kỳ tháng trước» lặp lại, ghi một lần dưới hàng KPI. Máy tính không hiện. */
export default function KpiGhiChu({ label }) {
  if (!label) return null;
  return <p className="kpi-ghi-chu">Tăng giảm so với {String(label).replace(/^(so với|vs)\s+/i, '')}</p>;
}
