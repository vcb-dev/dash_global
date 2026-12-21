/**
 * Báo cáo "Bán - Tồn - Đang về theo phân khúc" (giống VCB_Ban_Ton_Dang_Ve_Theo_Phan_Khuc).
 * - Phân khúc dùng TRỰC TIẾP dim_spu.phan_khuc (hệ thống chốt theo SL 30 ngày đến 19/12). Mã "(Đổi Mã)" cũ → "Chưa xếp nhóm".
 * - Loại: vật tư (hộp/khăn/nước rửa/túi/đo ni/giấy đảm bảo/đánh sáng/nút bông tai), Đá quý, Dịch vụ/Đặt hàng, Mã trung gian, Xi, kho loại trừ + chế tác.
 * - Bán = số lượng gộp (bỏ đơn hủy & hoàn). Lưu ý: cao hơn "số lượng thực ròng" của Sapo ~8–10% (Sapo trừ từng phần trả lại).
 * - Tồn = snapshot ~19/12. Đang về = fact_po_moi_nhat (so_luong_con_thieu) theo tháng ETA.
 * Chạy: node scripts/bao_cao_phan_khuc.js
 */
const fs = require('fs');
const path = require('path');
const XLSX = require('xlsx');
const { dbQuery, runWithSchema } = require('../be/lib/db');
const OUT_DIR = path.join(__dirname, '..', 'bao_cao');

const COLS = [
  { key: '2026-01', nhan: 'Bán T1/26' }, { key: '2026-02', nhan: 'Bán T2/26' }, { key: '2026-03', nhan: 'Bán T3/26' },
  { key: '2026-10', nhan: 'Bán T10/26' }, { key: '2026-11', nhan: 'Bán T11/26' }, { key: '2026-12', nhan: 'Bán 01–19/12' },
];
const VE_COLS = [
  { key: '2026-12', nhan: 'Về T12/26' }, { key: '2027-01', nhan: 'Về T1/27' },
  { key: '2027-02', nhan: 'Về T2/27' }, { key: '2027-03', nhan: 'Về T3/27' },
];
const SNAP_TON = '2026-12-18';
const SEGS = ['Bán chạy', 'Bán thường', 'Bán chậm', 'Tồn xấu', 'Chưa xếp nhóm'];
const r0 = (x) => Math.round(Number(x) || 0);

const LOC = `coalesce(loc.name,'') NOT IN (SELECT kho FROM vietnam.kho_loai_tru) AND NOT (coalesce(loc.name,'') ~* 'chế[[:space:]]*tác|che[[:space:]]*tac')`;
const KHOT = `t.kho NOT IN (SELECT kho FROM vietnam.kho_loai_tru) AND NOT (coalesce(t.kho,'') ~* 'chế[[:space:]]*tác|che[[:space:]]*tac')`;
const EXCL = (p) => `coalesce(${p}.ten_san_pham,'') NOT ILIKE '%hộp%' AND coalesce(${p}.ten_san_pham,'') NOT ILIKE '%khăn%' AND coalesce(${p}.ten_san_pham,'') NOT ILIKE '%nước rửa%'
  AND coalesce(${p}.ten_san_pham,'') NOT ILIKE '%túi%' AND coalesce(${p}.ten_san_pham,'') NOT ILIKE '%đo ni%' AND coalesce(${p}.ten_san_pham,'') NOT ILIKE '%giấy đảm bảo%'
  AND coalesce(${p}.ten_san_pham,'') NOT ILIKE '%nút bông tai%' AND coalesce(${p}.ten_san_pham,'') NOT ILIKE '%đánh sáng%'`;
const DIMX = (p) => `${p}.loai_ma='Sản phẩm' AND coalesce(${p}.phan_khuc,'') NOT IN ('Dịch vụ/Đặt hàng','Mã trung gian','Xi') AND coalesce(${p}.chung_loai,'')<>'Đá quý'`;
const SEG_SQL = (p) => `CASE WHEN coalesce(${p}.ten_san_pham,'') ~* 'đổi[[:space:]]*mã' THEN 'Chưa xếp nhóm'
  WHEN ${p}.phan_khuc IN ('Bán chạy','Bán thường','Bán chậm','Tồn xấu') THEN ${p}.phan_khuc ELSE 'Chưa xếp nhóm' END`;

async function build() {
  const dim = await dbQuery(`SELECT d.spu_key, d.ten_san_pham, d.chung_loai, ${SEG_SQL('d')} seg
    FROM vietnam.dim_spu d WHERE ${DIMX('d')} AND ${EXCL('d')}`);
  const gross = await dbQuery(`SELECT ol.spu, to_char(ol.date_key,'YYYY-MM') ym, sum(ol.quantity)::float q
    FROM vietnam.fact_order_line ol JOIN vietnam.fact_order o ON o.order_key=ol.order_key
    LEFT JOIN vietnam.dim_location loc ON loc.location_key=ol.location_key
    WHERE (ol.date_key BETWEEN '2026-01-01' AND '2026-03-31' OR ol.date_key BETWEEN '2026-10-01' AND '2026-12-19')
      AND o.ngay_huy IS NULL AND o.ngay_hoan IS NULL AND ${LOC} GROUP BY 1,2`);
  const ton = await dbQuery(`SELECT t.spu_key, sum(t.inventory_qty)::float q
    FROM vietnam.fact_ton_kho_moi_nhat t WHERE t.ngay='${SNAP_TON}' AND ${KHOT} AND t.inventory_qty>0 GROUP BY 1`);
  const po = await dbQuery(`SELECT spu_key, to_char(han_giao,'YYYY-MM') ym, sum(so_luong_con_thieu)::float q
    FROM vietnam.fact_po_moi_nhat WHERE so_luong_con_thieu>0 AND han_giao>='2026-12-01' GROUP BY 1,2`);

  const S = new Map();
  for (const r of dim.rows) S.set(r.spu_key, { spu: r.spu_key, name: r.ten_san_pham || '', cl: r.chung_loai || '', seg: r.seg, m: {}, ton: 0, ve: {} });
  for (const r of gross.rows) { const s = S.get(r.spu); if (s) s.m[r.ym] = (s.m[r.ym] || 0) + r.q; }
  for (const r of ton.rows) { const s = S.get(r.spu_key); if (s) s.ton += r.q; }
  for (const r of po.rows) { const s = S.get(r.spu_key); if (s) s.ve[r.ym] = (s.ve[r.ym] || 0) + r.q; }
  return S;
}

function sheets(S) {
  const segAgg = {}; for (const seg of SEGS) segAgg[seg] = { m: {}, ton: 0, ve: {} };
  for (const s of S.values()) { const a = segAgg[s.seg]; for (const c of COLS) a.m[c.key] = (a.m[c.key] || 0) + (s.m[c.key] || 0); a.ton += s.ton; for (const v of VE_COLS) a.ve[v.key] = (a.ve[v.key] || 0) + (s.ve[v.key] || 0); }
  const all = { m: {}, ton: 0, ve: {} };
  for (const seg of SEGS) { for (const c of COLS) all.m[c.key] = (all.m[c.key] || 0) + segAgg[seg].m[c.key]; all.ton += segAgg[seg].ton; for (const v of VE_COLS) all.ve[v.key] = (all.ve[v.key] || 0) + segAgg[seg].ve[v.key]; }
  const line = (label, a) => { const ve = VE_COLS.map((v) => r0(a.ve[v.key] || 0)); return [label, ...COLS.map((c) => r0(a.m[c.key] || 0)), r0(a.ton), ...ve, ve.reduce((x, y) => x + y, 0)]; };

  const head = ['Phân khúc', ...COLS.map((c) => c.nhan), 'Tồn 18/12', ...VE_COLS.map((v) => v.nhan), 'Tổng đang về'];
  const aoa = [['PHÂN KHÚC SPU | BÁN, TỒN VÀ ĐANG VỀ'],
    ['Đơn vị: sản phẩm. Phân khúc theo hệ thống (dim_spu, chốt SL 30 ngày đến 19/12). Tồn snapshot 18/12; PO chốt gần 19/12.'], head];
  for (const seg of SEGS) aoa.push(line(seg, segAgg[seg]));
  aoa.push(line('TỔNG', all));
  aoa.push([]);
  aoa.push(['Bán = số lượng gộp (đã bỏ đơn hủy & hoàn). Cao hơn "số lượng thực ròng" của Sapo ~8–10% do Sapo trừ từng phần trả lại.']);
  aoa.push(['Mã "(Đổi Mã)" cũ gộp vào "Chưa xếp nhóm". Đã loại vật tư, đá quý, dịch vụ/đặt hàng, mã trung gian, kho loại trừ & chế tác.']);

  const dHead = ['Mã gốc', 'Tên sản phẩm', 'Chủng loại', 'Phân khúc', ...COLS.map((c) => c.key.replace('2026-', 'T')), 'Tồn 18/12', ...VE_COLS.map((v) => v.nhan), 'Tổng đang về'];
  const det = [['CHI TIẾT THEO MÃ GỐC'], ['Sắp theo phân khúc rồi tổng vận động (bán + tồn).'], dHead];
  const arr = [...S.values()].sort((a, b) => SEGS.indexOf(a.seg) - SEGS.indexOf(b.seg)
    || (b.ton + Object.values(b.m).reduce((x, y) => x + y, 0)) - (a.ton + Object.values(a.m).reduce((x, y) => x + y, 0)));
  for (const s of arr) {
    const tongMuc = s.ton + Object.values(s.m).reduce((x, y) => x + y, 0) + Object.values(s.ve).reduce((x, y) => x + y, 0);
    if (tongMuc === 0) continue;
    const ve = VE_COLS.map((v) => r0(s.ve[v.key] || 0));
    det.push([s.spu, s.name, s.cl, s.seg, ...COLS.map((c) => r0(s.m[c.key] || 0)), r0(s.ton), ...ve, ve.reduce((x, y) => x + y, 0)]);
  }
  return { aoa, det, segAgg, all };
}

async function main() {
  if (!fs.existsSync(OUT_DIR)) fs.mkdirSync(OUT_DIR, { recursive: true });
  const S = await build();
  const { aoa, det, segAgg, all } = sheets(S);
  const FILE = { 'Bán chạy': [39, 39, 27, 4139, 2867, 2578], 'Bán thường': [33, 25, 48, 1222, 1056, 808], 'Bán chậm': [1252, 890, 918, 1580, 854, 803], 'Tồn xấu': [2013, 1891, 1958, 184, 26, 2], 'Chưa xếp nhóm': [4345, 4001, 4083, 391, 14, 1], 'TỔNG': [7682, 6846, 7034, 7516, 4817, 4192] };
  console.log('Phân khúc  [mình]  vs  [file]');
  for (const seg of [...SEGS, 'TỔNG']) { const a = seg === 'TỔNG' ? all : segAgg[seg]; console.log(`  ${seg}: [${COLS.map((c) => r0(a.m[c.key] || 0)).join(', ')}]  vs  [${FILE[seg].join(', ')}]`); }
  console.log('  Tồn:', r0(all.ton), '(file 10506) | Đang về:', VE_COLS.reduce((x, v) => x + r0(all.ve[v.key] || 0), 0), '(file 4050)');

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'Phân khúc SPU');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(det), 'Chi tiết mã gốc');
  const file = path.join(OUT_DIR, 'VCB_Ban_Ton_Dang_Ve_Theo_Phan_Khuc_2026.xlsx');
  XLSX.writeFile(wb, file);
  console.log('XONG:', file, '| mã gốc:', det.length - 3);
}
runWithSchema('vietnam', main).then(() => process.exit(0)).catch((e) => { console.error('FATAL', e.stack || e.message); process.exit(1); });
