/** Thập phân dấu chấm (2.561), không dùng dấu phẩy kiểu vi-VN. */
function dec(n, dig) {
  return Number(n).toLocaleString('en-US', {
    minimumFractionDigits: dig,
    maximumFractionDigits: dig,
  });
}

export const fmt = {
  num(n, dig = 0) {
    if (n == null || Number.isNaN(Number(n))) return '—';
    return dec(n, dig);
  },
  /** < 1 tỷ → M (1 chữ số); ≥ 1 tỷ → "2.561 tỷ" (3 chữ số thập phân). */
  money(n) {
    if (n == null || Number.isNaN(Number(n))) return '—';
    const v = Number(n);
    if (Math.abs(v) >= 1e9) return `${dec(v / 1e9, 3)} tỷ`;
    if (Math.abs(v) >= 1e6) return `${dec(v / 1e6, 1)}M`;
    if (Math.abs(v) >= 1e3) return `${dec(v / 1e3, 0)}K`;
    return dec(v, 0);
  },
  moneyFull(n) {
    if (n == null || Number.isNaN(Number(n))) return '—';
    return dec(n, 0);
  },
  /** Alias — cùng quy tắc money. */
  trieu(n) {
    return fmt.money(n);
  },
  pct(n) {
    if (n == null || Number.isNaN(Number(n))) return '—';
    return `${dec(Number(n) * 100, 1)}%`;
  },
};
