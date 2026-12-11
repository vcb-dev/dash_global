export async function api(path, params = {}) {
  const url = new URL(path, window.location.origin);
  for (const [k, v] of Object.entries(params)) if (v != null && v !== '') url.searchParams.set(k, v);
  const r = await fetch(url.pathname + '?' + url.searchParams);
  if (!r.ok) throw new Error(`${path} ${r.status}`);
  return r.json();
}

export function fmtN(n, d = 0) {
  if (n == null || isNaN(n)) return '—';
  return Number(n).toLocaleString('vi-VN', { maximumFractionDigits: d });
}
export function fmtMoney(n) {
  if (!n) return '0';
  const abs = Math.abs(n);
  if (abs >= 1e9) return (n / 1e9).toFixed(2) + ' tỷ';
  if (abs >= 1e6) return (n / 1e6).toFixed(1) + ' tr';
  if (abs >= 1e3) return (n / 1e3).toFixed(1) + ' k';
  return String(n);
}
export function delta(a, b) {
  const x = Number(a || 0), y = Number(b || 0);
  if (!y) return null;
  return ((x - y) / y) * 100;
}
