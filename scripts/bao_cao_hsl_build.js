/* Dựng Excel + HTML 8 trang cho Báo cáo Hàng số lượng 2026. Chạy: node scripts/bao_cao_hsl_build.js */
const fs = require('fs');
const path = require('path');
const XLSX = require('xlsx');
const { runWithSchema } = require('../be/lib/db');
const D = require('./bao_cao_hang_so_luong');

const NHOMS = ['Bán chạy', 'Bán thường', 'Bán chậm', 'Tồn xấu'];
const MAU_NHOM = { 'Bán chạy': '#2f9e5a', 'Bán thường': '#2f6fb0', 'Bán chậm': '#e0a52b', 'Tồn xấu': '#d4483f' };
const CATS = ['Nhẫn', 'Dây chuyền', 'Lắc tay', 'Bông tai', 'Mặt dây', 'Kiềng', 'Vòng', 'Charm', 'Chốt bông tai'];

const r0 = (x) => Math.round(Number(x) || 0);
const fmtInt = (x) => r0(x).toLocaleString('de-DE'); // dấu chấm phân nhóm
function fmtTien(x) {
  x = Number(x) || 0;
  if (x >= 1e9) return (x / 1e9).toFixed(2).replace('.', ',') + ' tỷ';
  if (x >= 1e6) return r0(x / 1e6) + ' tr';
  return r0(x).toLocaleString('de-DE');
}
const pct = (cur, prev) => (!prev ? '' : (cur >= prev ? '+' : '') + r0(((cur - prev) / prev) * 100) + '%');

function aggKy(ky) {
  const o = { soMa: ky.length, sl: 0, dt: 0, tonSl: 0, tonGt: 0 };
  for (const r of ky) { o.sl += r.sl; o.dt += r.dt; o.tonSl += r.tonSl; o.tonGt += r.tonGt; }
  return o;
}
function groupBy(ky, key) {
  const m = {}; for (const r of ky) { (m[r[key]] = m[r[key]] || []).push(r); } return m;
}

// ---------- EXCEL ----------
function xuatExcel(data, file) {
  const wb = XLSX.utils.book_new();
  const { S, donByYm } = data;
  const { kyDau, kyCuoi } = D.tongHop(S);

  // Sheet Tổng quan (theo tháng)
  const tq = [['Kỳ', 'Số đơn', 'Mã có bán', 'SL bán', 'Doanh thu (chốt)', 'Giá bán TB/SP', 'Tồn cuối (SL)', 'Tồn cuối (giá vốn)']];
  for (const m of D.MONTHS) {
    const d = donByYm[m.ym] || {};
    let dt = 0; for (const s of S.values()) dt += s.dt[m.ym] || 0;
    let tsl = 0, tgt = 0; for (const s of S.values()) { const t = s.ton[m.snap]; if (t) { tsl += t.sl; tgt += t.gt; } }
    tq.push([m.nhan, d.don || 0, d.ma || 0, r0(d.sl), r0(dt), d.sl ? r0(dt / d.sl) : 0, r0(tsl), r0(tgt)]);
  }
  const ad = aggKy(kyDau), ac = aggKy(kyCuoi);
  tq.push(['3 tháng đầu (T1–T3)', '', '', r0(ad.sl), r0(ad.dt), ad.sl ? r0(ad.dt / ad.sl) : 0, r0(ad.tonSl), r0(ad.tonGt)]);
  tq.push(['3 tháng cuối (T10–T12)', '', '', r0(ac.sl), r0(ac.dt), ac.sl ? r0(ac.dt / ac.sl) : 0, r0(ac.tonSl), r0(ac.tonGt)]);
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(tq), 'Tổng quan');

  // Sheet 4 nhóm
  const gd = groupBy(kyDau, 'nhom'), gc = groupBy(kyCuoi, 'nhom');
  const nh = [['Nhóm', 'Số mã đầu', 'Số mã cuối', 'SL bán đầu', 'SL bán cuối', 'DT đầu', 'DT cuối', 'Tồn SL 31/3', 'Tồn SL 17/12', 'GT tồn 31/3', 'GT tồn 17/12']];
  for (const n of NHOMS) {
    const a = aggKy(gd[n] || []), b = aggKy(gc[n] || []);
    nh.push([n, a.soMa, b.soMa, r0(a.sl), r0(b.sl), r0(a.dt), r0(b.dt), r0(a.tonSl), r0(b.tonSl), r0(a.tonGt), r0(b.tonGt)]);
  }
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(nh), '4 nhóm');

  // Chi tiết từng kỳ
  for (const [name, ky, div] of [['Chi tiết 3 đầu', kyDau, D.DIV.dau], ['Chi tiết 3 cuối', kyCuoi, D.DIV.cuoi]]) {
    const rows = [['SPU', 'Tên sản phẩm', 'Chủng loại', 'Nhóm', 'SL bán 3 tháng', 'TB/tháng', 'Doanh thu', 'Tồn cuối (SL)', 'Tồn cuối (giá vốn)', 'Đủ bán (tháng)', 'Cần thêm để đủ 2 tháng']];
    const sorted = [...ky].sort((a, b) => NHOMS.indexOf(a.nhom) - NHOMS.indexOf(b.nhom) || b.sl - a.sl || b.tonSl - a.tonSl);
    for (const r of sorted) {
      const duBan = r.tb > 0 ? +(r.tonSl / r.tb).toFixed(1) : (r.tonSl > 0 ? 999 : 0);
      const canThem = Math.max(0, Math.ceil(2 * r.tb - r.tonSl));
      rows.push([r.spu, r.name, r.cl, r.nhom, r0(r.sl), +r.tb.toFixed(1), r0(r.dt), r0(r.tonSl), r0(r.tonGt), duBan, canThem]);
    }
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), name);
  }
  XLSX.writeFile(wb, file);
  return { kyDau, kyCuoi, ad, ac, gd, gc };
}

// ---------- HTML ----------
function barChart(items, { w = 560, h = 230, color = '#2f6fb0', hiColor = '#9fc0e0', fmt = fmtInt } = {}) {
  const pad = { l: 8, r: 8, t: 24, b: 22 };
  const max = Math.max(1, ...items.map((i) => i.v));
  const bw = (w - pad.l - pad.r) / items.length;
  let bars = '';
  items.forEach((it, i) => {
    const bh = ((h - pad.t - pad.b) * it.v) / max;
    const x = pad.l + i * bw + bw * 0.18, bwi = bw * 0.64, y = h - pad.b - bh;
    bars += `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${bwi.toFixed(1)}" height="${bh.toFixed(1)}" rx="3" fill="${it.hi ? hiColor : color}"/>`;
    bars += `<text x="${(x + bwi / 2).toFixed(1)}" y="${(y - 5).toFixed(1)}" text-anchor="middle" font-size="12" font-weight="600" fill="#334">${fmt(it.v)}</text>`;
    bars += `<text x="${(x + bwi / 2).toFixed(1)}" y="${(h - 6).toFixed(1)}" text-anchor="middle" font-size="12" fill="#667">${it.label}</text>`;
  });
  return `<svg viewBox="0 0 ${w} ${h}" width="100%" preserveAspectRatio="xMidYMid meet">${bars}</svg>`;
}
function stack100(rows, { w = 820, h = 30, labelW = 170 } = {}) {
  // rows: {label, parts:[{v,color,txt}]}
  const barW = w - labelW;
  let out = '';
  const total = rows.parts.reduce((s, p) => s + p.v, 0) || 1;
  let x = labelW;
  out += `<text x="0" y="${h / 2 + 4}" font-size="12" fill="#445">${rows.label}</text>`;
  for (const p of rows.parts) {
    const pw = (barW * p.v) / total;
    out += `<rect x="${x.toFixed(1)}" y="2" width="${pw.toFixed(1)}" height="${h - 6}" fill="${p.color}"/>`;
    const pctv = Math.round((p.v / total) * 100);
    if (pctv >= 6) out += `<text x="${(x + pw / 2).toFixed(1)}" y="${h / 2 + 4}" text-anchor="middle" font-size="11" font-weight="600" fill="#fff">${pctv}%</text>`;
    x += pw;
  }
  return out;
}
function hbars(items, { w = 540, rowH = 26, max } = {}) {
  max = max || Math.max(1, ...items.map((i) => i.total));
  const labelW = 110, barW = w - labelW - 44;
  let out = '', y = 0;
  for (const it of items) {
    out += `<text x="0" y="${y + rowH / 2 + 4}" font-size="12" fill="#445">${it.label}</text>`;
    let x = labelW;
    for (const p of it.parts) { const pw = (barW * p.v) / max; out += `<rect x="${x.toFixed(1)}" y="${y + 3}" width="${pw.toFixed(1)}" height="${rowH - 8}" fill="${p.color}"/>`; x += pw; }
    out += `<text x="${(x + 6).toFixed(1)}" y="${y + rowH / 2 + 4}" font-size="12" font-weight="600" fill="#334">${fmtInt(it.total)}</text>`;
    y += rowH;
  }
  return `<svg viewBox="0 0 ${w} ${y}" width="100%">${out}</svg>`;
}
const esc = (s) => String(s || '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

function xuatHtml(data, file) {
  const { S, donByYm } = data;
  const { kyDau, kyCuoi } = D.tongHop(S);
  const ad = aggKy(kyDau), ac = aggKy(kyCuoi);
  const gd = groupBy(kyDau, 'nhom'), gc = groupBy(kyCuoi, 'nhom');
  // monthly aggregates
  const mAgg = D.MONTHS.map((m) => {
    const d = donByYm[m.ym] || {};
    let dt = 0; for (const s of S.values()) dt += s.dt[m.ym] || 0;
    let tsl = 0, tgt = 0; for (const s of S.values()) { const t = s.ton[m.snap]; if (t) { tsl += t.sl; tgt += t.gt; } }
    return { ...m, don: d.don || 0, ma: d.ma || 0, sl: r0(d.sl), dt, tsl, tgt };
  });
  // nhóm theo tháng (in-month SL)
  const monGroups = D.MONTHS.map((m) => {
    const c = { 'Bán chạy': 0, 'Bán thường': 0, 'Bán chậm': 0, 'Tồn xấu': 0 };
    for (const s of S.values()) {
      const sl = m.ym === '2026-12' ? s.t12_30d : (s.m[m.ym] || 0);
      const ton = (s.ton[m.snap] || {}).sl || 0;
      const n = D.nhomOf(sl, ton); if (n) c[n]++;
    }
    return { nhan: m.nhan, c };
  });
  // category counts
  function catCounts(ky) {
    const out = {}; for (const cat of CATS) out[cat] = { 'Bán chạy': 0, 'Bán thường': 0, 'Bán chậm': 0, 'Tồn xấu': 0, total: 0 };
    for (const r of ky) { const cat = CATS.includes(r.cl) ? r.cl : null; if (!cat) continue; out[cat][r.nhom]++; out[cat].total++; }
    return out;
  }
  const catDau = catCounts(kyDau), catCuoi = catCounts(kyCuoi);

  // KPI cards
  const slTbC = ac.sl / D.DIV.cuoi, slTbD = ad.sl / D.DIV.dau;
  const dtTbC = ac.dt / D.DIV.cuoi, dtTbD = ad.dt / D.DIV.dau;
  const kpis = [
    { t: 'SL bán TB/tháng · 3 tháng cuối', v: fmtInt(slTbC), d: pct(slTbC, slTbD), sub: '3 tháng đầu: ' + fmtInt(slTbD) },
    { t: 'Doanh thu TB/tháng · 3 tháng cuối', v: fmtTien(dtTbC), d: pct(dtTbC, dtTbD), sub: '3 tháng đầu: ' + fmtTien(dtTbD) },
    { t: 'Tồn cuối kỳ (SL) · 3 tháng cuối', v: fmtInt(ac.tonSl), d: pct(ac.tonSl, ad.tonSl), sub: '3 tháng đầu: ' + fmtInt(ad.tonSl) },
    { t: 'Giá trị tồn (giá vốn) · 3 tháng cuối', v: fmtTien(ac.tonGt), d: pct(ac.tonGt, ad.tonGt), sub: '3 tháng đầu: ' + fmtTien(ad.tonGt) },
  ];
  const kpiHtml = kpis.map((k) => {
    const neg = k.d.startsWith('-');
    return `<div class="kpi"><div class="kt">${k.t}</div><div class="kv">${k.v} <span class="kd ${neg ? 'down' : 'up'}">${k.d}</span></div><div class="ks">${k.sub}</div></div>`;
  }).join('');

  // page1 table
  let p1t = '<tr><th>Kỳ</th><th>Số đơn</th><th>Mã có bán</th><th>SL bán</th><th>Doanh thu</th><th>Giá bán TB/SP</th><th>Tồn cuối (SL)</th><th>Tồn cuối (giá vốn)</th></tr>';
  for (const m of mAgg) p1t += `<tr><td>${m.nhan}</td><td>${fmtInt(m.don)}</td><td>${fmtInt(m.ma)}</td><td>${fmtInt(m.sl)}</td><td>${fmtTien(m.dt)}</td><td>${fmtInt(m.sl ? m.dt / m.sl : 0)}</td><td>${fmtInt(m.tsl)}</td><td>${fmtTien(m.tgt)}</td></tr>`;
  p1t += `<tr class="sum"><td>3 tháng đầu (T1–T3)</td><td></td><td></td><td>${fmtInt(ad.sl)}</td><td>${fmtTien(ad.dt)}</td><td>${fmtInt(ad.sl ? ad.dt / ad.sl : 0)}</td><td>${fmtInt(ad.tonSl)}</td><td>${fmtTien(ad.tonGt)}</td></tr>`;
  p1t += `<tr class="sum"><td>3 tháng cuối (T10–T12)</td><td></td><td></td><td>${fmtInt(ac.sl)}</td><td>${fmtTien(ac.dt)}</td><td>${fmtInt(ac.sl ? ac.dt / ac.sl : 0)}</td><td>${fmtInt(ac.tonSl)}</td><td>${fmtTien(ac.tonGt)}</td></tr>`;

  // page2 100% bars
  function stackRow(label, agg, totalKey) {
    const total = NHOMS.reduce((s, n) => s + agg[n], 0) || 1;
    return { label, parts: NHOMS.map((n) => ({ v: agg[n], color: MAU_NHOM[n] })) };
  }
  const maDau = {}, maCuoi = {}, slDau = {}, slCuoi = {}, gtDau = {}, gtCuoi = {};
  for (const n of NHOMS) { const a = aggKy(gd[n] || []), b = aggKy(gc[n] || []); maDau[n] = a.soMa; maCuoi[n] = b.soMa; slDau[n] = a.sl; slCuoi[n] = b.sl; gtDau[n] = a.tonGt; gtCuoi[n] = b.tonGt; }
  const bars2 = [
    ['Số mã · 3 tháng đầu', maDau], ['Số mã · 3 tháng cuối', maCuoi],
    ['Doanh thu · 3 tháng đầu', slDau], ['Doanh thu · 3 tháng cuối', slCuoi],
    ['Giá trị tồn · 3 tháng đầu', gtDau], ['Giá trị tồn · 3 tháng cuối', gtCuoi],
  ];
  let bars2svg = '<svg viewBox="0 0 860 220" width="100%">';
  bars2.forEach((b, i) => { bars2svg += `<g transform="translate(0,${i * 36})">${stack100Row(b[0], b[1])}</g>`; });
  bars2svg += '</svg>';
  function stack100Row(label, agg) {
    const total = NHOMS.reduce((s, n) => s + agg[n], 0) || 1; let x = 180; let out = `<text x="0" y="20" font-size="12" fill="#445">${label}</text>`;
    for (const n of NHOMS) { const pw = (660 * agg[n]) / total; const p = Math.round((agg[n] / total) * 100); out += `<rect x="${x.toFixed(1)}" y="6" width="${pw.toFixed(1)}" height="20" fill="${MAU_NHOM[n]}"/>`; if (p >= 6) out += `<text x="${(x + pw / 2).toFixed(1)}" y="20" text-anchor="middle" font-size="11" font-weight="600" fill="#fff">${p}%</text>`; x += pw; } return out;
  }

  // page2 table
  let p2t = '<tr><th>Nhóm</th><th>Số mã đầu</th><th>Số mã cuối</th><th>SL bán đầu</th><th>SL bán cuối</th><th>DT đầu</th><th>DT cuối</th><th>Tồn SL 31/3</th><th>Tồn SL 17/12</th><th>GT tồn 31/3</th><th>GT tồn 17/12</th></tr>';
  for (const n of NHOMS) { const a = aggKy(gd[n] || []), b = aggKy(gc[n] || []); p2t += `<tr><td style="color:${MAU_NHOM[n]};font-weight:700">${n}</td><td>${fmtInt(a.soMa)}</td><td>${fmtInt(b.soMa)}</td><td>${fmtInt(a.sl)}</td><td>${fmtInt(b.sl)}</td><td>${fmtTien(a.dt)}</td><td>${fmtTien(b.dt)}</td><td>${fmtInt(a.tonSl)}</td><td>${fmtInt(b.tonSl)}</td><td>${fmtTien(a.tonGt)}</td><td>${fmtTien(b.tonGt)}</td></tr>`; }

  // page3 monthly stacked
  let p3mon = '<svg viewBox="0 0 560 300" width="100%">';
  const maxMon = Math.max(1, ...monGroups.map((g) => NHOMS.reduce((s, n) => s + g.c[n], 0)));
  const bw3 = 560 / monGroups.length;
  monGroups.forEach((g, i) => {
    let yb = 270; const x = i * bw3 + bw3 * 0.2, bwi = bw3 * 0.6;
    for (const n of NHOMS) { const bh = (240 * g.c[n]) / maxMon; yb -= bh; p3mon += `<rect x="${x.toFixed(1)}" y="${yb.toFixed(1)}" width="${bwi.toFixed(1)}" height="${bh.toFixed(1)}" fill="${MAU_NHOM[n]}"/>`; }
    p3mon += `<text x="${(x + bwi / 2).toFixed(1)}" y="288" text-anchor="middle" font-size="12" fill="#667">${g.nhan}</text>`;
  });
  p3mon += '</svg>';
  function catBars(cc) {
    const items = CATS.map((cat) => ({ label: cat, total: cc[cat].total, parts: NHOMS.map((n) => ({ v: cc[cat][n], color: MAU_NHOM[n] })) })).filter((i) => i.total > 0).sort((a, b) => b.total - a.total);
    return hbars(items, { w: 540, max: Math.max(1, ...items.map((i) => i.total)) });
  }

  // pages 4-7 lists
  function listTable(rows) {
    let t = '<tr><th>SPU</th><th>Tên sản phẩm</th><th>Chủng loại</th><th>SL bán 3 tháng</th><th>TB/tháng</th><th>Doanh thu</th><th>Tồn cuối kỳ</th></tr>';
    for (const r of rows) t += `<tr><td>${esc(r.spu)}</td><td class="nm">${esc(r.name)}</td><td>${esc(r.cl)}</td><td>${fmtInt(r.sl)}</td><td>${r.tb.toFixed(1).replace('.', ',')}</td><td>${fmtTien(r.dt)}</td><td>${fmtInt(r.tonSl)}</td></tr>`;
    return t;
  }
  function groupLists(ky, title) {
    let html = '';
    for (const n of NHOMS) {
      const rows = (groupBy(ky, 'nhom')[n] || []).slice();
      if (n === 'Bán chạy' || n === 'Bán thường') rows.sort((a, b) => b.sl - a.sl); else rows.sort((a, b) => b.tonSl - a.tonSl);
      const top = rows.slice(0, 12);
      html += `<div class="gl"><div class="glh" style="color:${MAU_NHOM[n]}">${n} <span>(${rows.length} mã)</span></div><table class="lst">${listTable(top)}</table></div>`;
    }
    return html;
  }

  const foot = (p) => `<div class="foot"><span>Hàng số lượng 2026 · ${new Date().toLocaleDateString('vi-VN')}</span><span>trang ${p}</span></div>`;
  const SUB = 'Bỏ kho chế tác, hàng «(chế tác)», kho hủy/media/mượn/chờ xử lý/đồ da/Vân Phong Các; bỏ hộp, khăn, túi, nước rửa bạc, dịch vụ. Đơn hủy/hoàn đã loại. T12 tính đến 17/12.';

  const css = `
  <style>
  @page{size:A4 landscape;margin:10mm}
  *{box-sizing:border-box} body{font-family:'Segoe UI',Arial,sans-serif;color:#223;margin:0;background:#eceff3}
  .page{width:277mm;min-height:190mm;background:#fff;margin:8px auto;padding:10mm 12mm;position:relative;box-shadow:0 1px 6px rgba(0,0,0,.12)}
  @media print{.page{box-shadow:none;margin:0;page-break-after:always}}
  h1{font-size:22px;margin:0 0 2px} .sub{color:#667;font-size:12px;margin:0 0 12px;max-width:900px}
  .kpis{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin:8px 0 16px}
  .kpi{border:1px solid #dde3ea;border-radius:8px;padding:10px 12px} .kt{font-size:11px;color:#778} .kv{font-size:26px;font-weight:700;margin:4px 0} .ks{font-size:11px;color:#889}
  .kd{font-size:13px;font-weight:700} .kd.up{color:#2f9e5a} .kd.down{color:#d4483f}
  .two{display:grid;grid-template-columns:1fr 1fr;gap:18px} .ch h3{font-size:14px;margin:0 0 4px}
  table{border-collapse:collapse;width:100%;font-size:11.5px;margin-top:8px}
  th{background:#223a5e;color:#fff;text-align:left;padding:5px 7px;font-weight:600}
  td{padding:4px 7px;border-bottom:1px solid #eef1f5} td:not(:nth-child(2)),th:not(:nth-child(2)){text-align:right} td:first-child,th:first-child{text-align:left}
  tr.sum td{font-weight:700;background:#f3f6fa}
  .lst th:nth-child(2),.lst td:nth-child(2){text-align:left} .lst td.nm{max-width:360px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .gl{margin-bottom:10px} .glh{font-size:14px;font-weight:700;margin-top:6px} .glh span{color:#889;font-weight:400;font-size:12px}
  .legend{display:flex;gap:16px;font-size:12px;margin:6px 0}.legend b{display:inline-block;width:11px;height:11px;border-radius:2px;margin-right:4px;vertical-align:middle}
  .foot{position:absolute;bottom:6mm;left:12mm;right:12mm;display:flex;justify-content:space-between;color:#99a;font-size:10px;border-top:1px solid #eee;padding-top:4px}
  .note{background:#fff8e6;border:1px solid #f0d98a;border-radius:8px;padding:10px 14px;font-size:12px;color:#5a4a1a;margin-top:10px}
  ul{font-size:12px;line-height:1.7;color:#334}
  </style>`;
  const legend = `<div class="legend">${NHOMS.map((n) => `<span><b style="background:${MAU_NHOM[n]}"></b>${n}</span>`).join('')}</div>`;

  const html = `<!DOCTYPE html><html lang="vi"><head><meta charset="utf-8"><title>Báo cáo Hàng số lượng 2026</title>${css}</head><body>
  <div class="page">
    <h1>Hàng số lượng: 3 tháng đầu và 3 tháng cuối năm 2026</h1><p class="sub">${SUB}</p>
    <div class="kpis">${kpiHtml}</div>
    <div class="two"><div class="ch"><h3>Số lượng bán theo tháng</h3>${barChart(mAgg.map((m) => ({ label: m.nhan, v: m.sl, hi: m.nhan === 'T12' })))}</div>
    <div class="ch"><h3>Doanh thu theo tháng</h3>${barChart(mAgg.map((m) => ({ label: m.nhan, v: Math.round(m.dt / 1e6), hi: m.nhan === 'T12' })), { color: '#2f6fb0', fmt: (v) => fmtTien(v * 1e6) })}</div></div>
    <table>${p1t}</table>${foot(1)}
  </div>
  <div class="page">
    <h1>Bốn nhóm hàng: 3 tháng đầu so với 3 tháng cuối</h1><p class="sub">Nhóm theo SL bán trung bình/tháng của mã (SPU): ≥30 bán chạy · 10–29 bán thường · 1–9 bán chậm · 0 mà còn tồn = tồn xấu.</p>
    ${legend}<div style="font-weight:600;font-size:13px;margin:6px 0">Cơ cấu theo nhóm (mỗi thanh = 100%)</div>${bars2svg}
    <table>${p2t}</table>${foot(2)}
  </div>
  <div class="page">
    <h1>Số mã mỗi nhóm theo tháng và theo chủng loại</h1><p class="sub">Theo tháng: nhóm theo SL bán trong tháng (T12 dùng 30 ngày 18/11–17/12). Theo chủng loại: nhóm theo 3 tháng.</p>${legend}
    <div class="two"><div class="ch"><h3>Số mã mỗi nhóm, từng tháng</h3>${p3mon}</div>
    <div class="ch"><h3>Số mã theo chủng loại · 3 tháng đầu (T1–T3)</h3>${catBars(catDau)}<h3 style="margin-top:10px">Số mã theo chủng loại · 3 tháng cuối (T10–T12)</h3>${catBars(catCuoi)}</div></div>${foot(3)}
  </div>
  <div class="page">
    <h1>Danh sách mã · 3 tháng cuối (T10–T12)</h1><p class="sub">Bán chạy/bán thường xếp theo SL bán; bán chậm/tồn xấu xếp theo tồn cuối kỳ. Tối đa 12 mã mỗi nhóm — đủ ở file Excel.</p>
    ${groupLists(kyCuoi)}${foot(4)}
  </div>
  <div class="page">
    <h1>Danh sách mã · 3 tháng đầu (T1–T3)</h1><p class="sub">Bán chạy/bán thường xếp theo SL bán; bán chậm/tồn xấu xếp theo tồn cuối kỳ. Tối đa 12 mã mỗi nhóm — đủ ở file Excel.</p>
    ${groupLists(kyDau)}${foot(5)}
  </div>
  <div class="page">
    <h1>Cách tính và nguồn số liệu</h1>
    <ul>
      <li><b>Số lượng bán & phân nhóm:</b> tất cả đơn (fact_order_line), bỏ đơn hủy & đơn hoàn toàn bộ; SL = quantity theo dòng.</li>
      <li><b>Doanh thu:</b> "doanh thu chốt" của dashboard app (fact_doanh_thu_moi_nhat, order_revenue_vnd).</li>
      <li><b>Tồn cuối kỳ:</b> snapshot Supabase (31/1, 28/2, 31/3, 31/10, 30/11, 17/12), cùng bộ lọc kho.</li>
      <li><b>Loại trừ kho:</b> kho_loai_tru (kho hủy, Media mượn, Hàng mượn, Chờ xử lý, Đồ Da, Vân Phong Các) + Kho Chế tác-Mẫu.</li>
      <li><b>Không tính:</b> hàng «(chế tác)», hộp, khăn, túi, bộ đo ni, giấy đảm bảo, nước rửa bạc, dịch vụ, đánh sáng, nút bông tai, mã trung gian, Đá quý (G).</li>
      <li><b>SPU</b> = phần trước dấu «-» đầu tiên của SKU. Chủng loại theo chữ cái đầu.</li>
      <li><b>Phân nhóm 3 tháng:</b> SL bán TB/tháng (T12 quy đổi 17/31 tháng). Ngưỡng: ≥30 / 10–29 / 1–9 / 0 còn tồn.</li>
    </ul>
    <div class="note"><b>Lưu ý so với bản PDF cũ (18/12):</b> bản cũ kéo thẳng từ Sapo API; báo cáo này dựng từ dữ liệu Supabase (khớp dashboard). KPI theo tháng và nhóm Bán chạy/Bán thường bám sát; riêng tách <b>Bán chậm ↔ Tồn xấu</b> và Doanh thu có thể lệch ~10–15% do khác nguồn và cách gộp SKU cũ/đổi mã.</div>
    ${foot(6)}
  </div>
  </body></html>`;
  fs.writeFileSync(file, html, 'utf8');
}

runWithSchema('vietnam', async () => {
  if (!fs.existsSync(D.OUT_DIR)) fs.mkdirSync(D.OUT_DIR, { recursive: true });
  const data = await D.layDuLieu();
  const xlsxFile = path.join(D.OUT_DIR, 'Hang_so_luong_2026.xlsx');
  const htmlFile = path.join(D.OUT_DIR, 'Bao_cao_hang_so_luong_2026.html');
  xuatExcel(data, xlsxFile);
  xuatHtml(data, htmlFile);
  console.log('XONG:\n  ', xlsxFile, '\n  ', htmlFile);
}).then(() => process.exit(0)).catch((e) => { console.error('FATAL', e.stack || e.message); process.exit(1); });
