import { fmt } from './format';

const MAX_DONG = 15;

/**
 * Tooltip cho ô «DT mã trung gian» (Global): giá trị lúc chốt đơn, tách phần còn mã trung gian
 * và phần đã đổi sang mã sản phẩm thật (liệt kê từng mã + tiền).
 * ct = kpi.dt_trung_gian_ct từ API; null → dùng tip mặc định.
 */
export function tipMaTrungGian(ct, fallback) {
  if (!ct) return fallback;
  const lines = [
    `DT mã trung gian lúc chốt đơn: ${fmt.money(ct.tong)} (${fmt.num(ct.don)} đơn)`,
    `• Còn là mã trung gian: ${fmt.money(ct.con)} (${fmt.num(ct.don_con)} đơn)`,
    `• Đã đổi sang mã thật: ${fmt.money(ct.da_doi)} (${fmt.num(ct.don_doi)} đơn)`,
  ];
  const ds = ct.doi_sang || [];
  if (ds.length) {
    lines.push('', 'Đã đổi sang:');
    for (const r of ds.slice(0, MAX_DONG)) {
      lines.push(`  – ${r.ten}: ${fmt.money(r.tien)}${r.don > 1 ? ` (${r.don} đơn)` : ''}`);
    }
    if (ds.length > MAX_DONG) {
      const conLai = ds.slice(MAX_DONG);
      const tien = conLai.reduce((s, r) => s + (Number(r.tien) || 0), 0);
      lines.push(`  … và ${conLai.length} mã khác: ${fmt.money(tien)}`);
    }
  }
  return lines.join('\n');
}

export function subMaTrungGian(ct) {
  if (!ct || !ct.tong) return undefined;
  return `Đã đổi mã ${fmt.money(ct.da_doi)} · còn ${fmt.money(ct.con)}`;
}
