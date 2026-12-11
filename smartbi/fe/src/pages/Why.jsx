import React, { useEffect, useMemo, useState } from 'react';
import { api, fmtMoney, fmtN, delta } from '../lib/api.js';

function Signal({ title, status, children }) {
  const cls = status === 'red' ? 'bad' : status === 'yellow' ? 'warn' : 'good';
  const label = status === 'red' ? '⚠ Có tín hiệu — NGUYÊN NHÂN CHÍNH' : status === 'yellow' ? '⚠ Có tín hiệu nhẹ' : '○ Bình thường';
  return (
    <div className="panel">
      <h3>{title}</h3>
      <div><span className={'badge ' + cls}>{label}</span></div>
      <div style={{ marginTop: 10 }}>{children}</div>
    </div>
  );
}

export default function Why({ filters }) {
  const [data, setData] = useState(null);

  useEffect(() => {
    if (!filters.sku) { setData(null); return; }
    api('/api/why', filters).then(setData).catch(e => setData({ error: e.message }));
  }, [filters.from, filters.to, filters.sku]);

  const { row, prevRow } = useMemo(() => {
    const cur = (data?.current || [])[0] || null;
    const prev = (data?.previous || [])[0] || null;
    return { row: cur, prevRow: prev };
  }, [data]);

  if (!filters.sku) return <div className="empty">Nhập SKU vào ô lọc để chạy 4 giả thuyết</div>;
  if (!data) return <div className="empty">Đang tải…</div>;
  if (data.error) return <div className="empty">Lỗi: {data.error}</div>;
  if (!row) return <div className="empty">Không có data cho SKU {filters.sku}</div>;

  const oosRatio = row.days ? Number(row.days_oos) / Number(row.days) : 0;
  const succRate = row.orders ? Number(row.success) / Number(row.orders) : 0;
  const cancRate = row.orders ? Number(row.cancelled) / Number(row.orders) : 0;
  const cancRatePrev = prevRow && prevRow.orders ? Number(prevRow.cancelled) / Number(prevRow.orders) : 0;
  const adsDelta = delta(row.ads, prevRow?.ads);
  const gmvDelta = delta(row.gmv, prevRow?.gmv);

  const sigStock = oosRatio >= 0.3 ? 'red' : oosRatio >= 0.15 ? 'yellow' : 'green';
  const sigAds = adsDelta != null && adsDelta < -15 ? 'red' : adsDelta != null && adsDelta < -5 ? 'yellow' : 'green';
  const sigConv = succRate < 0.6 ? 'red' : succRate < 0.75 ? 'yellow' : 'green';
  const sigCanc = cancRate > cancRatePrev + 0.03 ? 'red' : cancRate > cancRatePrev + 0.01 ? 'yellow' : 'green';

  return (
    <>
      <h2 className="h2">Trang 5 — Vì sao DT giảm?</h2>
      <p className="sub">
        SKU <span className="badge">{filters.sku}</span> — {row.name || ''} ·
        ΔGMV: <b style={{ color: gmvDelta >= 0 ? 'var(--good)' : 'var(--bad)' }}>
          {gmvDelta == null ? '—' : gmvDelta.toFixed(1) + '%'}
        </b>
      </p>

      <div className="grid2">
        <Signal title="① Thiếu hàng / Hết tồn" status={sigStock}>
          <div>Số ngày hết tồn: <b>{row.days_oos}/{row.days} ngày</b> ({(oosRatio * 100).toFixed(0)}%)</div>
          <div>Tồn trung bình: {fmtN(row.inv_avg, 1)} pcs</div>
        </Signal>
        <Signal title="② Ads / Traffic" status={sigAds}>
          <div>Ads chi tiêu kỳ: <b>{fmtMoney(row.ads)}</b></div>
          <div>Kỳ trước: {fmtMoney(prevRow?.ads)}</div>
          <div>Δ ads: <b>{adsDelta == null ? '—' : adsDelta.toFixed(1) + '%'}</b></div>
          <div>Số lần chạy ads: {fmtN(row.ads_cnt)}</div>
        </Signal>
        <Signal title="③ Tỉ lệ chuyển đổi (Chốt → Thành công)" status={sigConv}>
          <div>Đơn chốt: <b>{fmtN(row.orders)}</b></div>
          <div>Đơn thành công: <b>{fmtN(row.success)}</b> ({(succRate * 100).toFixed(1)}%)</div>
        </Signal>
        <Signal title="④ Huỷ / Hoàn" status={sigCanc}>
          <div>Huỷ: <b>{fmtN(row.cancelled)}</b> ({(cancRate * 100).toFixed(1)}%)</div>
          <div>Kỳ trước: {(cancRatePrev * 100).toFixed(1)}%</div>
        </Signal>
      </div>

      <div className="panel">
        <h3>Kết luận & đề xuất hành động</h3>
        <ul>
          {sigStock === 'red' && <li><b>Nguyên nhân chính:</b> HẾT TỒN {(oosRatio * 100).toFixed(0)}% số ngày trong kỳ → thúc nhập hàng gấp.</li>}
          {sigAds === 'red' && <li><b>Ads giảm mạnh ({adsDelta.toFixed(1)}%)</b> → kiểm tra campaign status + budget.</li>}
          {sigConv === 'red' && <li><b>Tỷ lệ TC thấp {(succRate * 100).toFixed(1)}%</b> → rà quy trình xác nhận/giao.</li>}
          {sigCanc === 'red' && <li><b>Huỷ/Hoàn tăng bất thường</b> → rà chất lượng SPU + nhân viên bán.</li>}
          {sigStock !== 'red' && sigAds !== 'red' && sigConv !== 'red' && sigCanc !== 'red' && <li>Không có tín hiệu bất thường rõ ràng — ΔDT có thể do yếu tố thị trường.</li>}
        </ul>
      </div>
    </>
  );
}
