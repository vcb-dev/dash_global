/**
 * Tách 2 file theo ĐƠN CHỐT, từ đầu năm 2026 đến 19/12:
 *   1) Don_hang_so_luong_2026.xlsx — hàng bên mình NHẬP (loại chế tác, vật tư, dịch vụ, mã trung gian, đá quý).
 *   2) Don_che_tac_2026.xlsx       — hàng XƯỞNG CHẾ TÁC (tên có "chế tác").
 * Mỗi file: sheet "Tổng hợp tháng" (SL · DT · đơn chốt · số mã) trước, rồi "Chi tiết mã" (sắp theo DT giảm dần).
 * Nguồn: vietnam.fact_doanh_thu_moi_nhat (doanh thu chốt) + dim_spu. Chạy: node scripts/bao_cao_don_chot_tach.js
 */
const fs = require('fs');
const path = require('path');
const XLSX = require('xlsx');
const { dbQuery, runWithSchema } = require('../be/lib/db');
const OUT_DIR = path.join(__dirname, '..', 'bao_cao');

const LO = '2026-01-01', HI = '2026-12-19';
const MONTHS = ['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12'];
const mLabel = (ym) => 'T' + Number(ym.slice(5)) + '/26';
const r0 = (x) => Math.round(Number(x) || 0);
const NHOM = ['Bán chạy', 'Bán thường', 'Bán chậm', 'Tồn xấu', 'Hàng mới'];
const nhomOf = (pk) => (NHOM.includes(pk) ? pk : 'Khác');
const tDtAll = (ma) => ma.reduce((a, r) => a + r.dt, 0);
// gom theo phân nhóm 30 ngày từ danh sách mã
function gomNhom(ma) {
  const g = new Map();
  for (const r of ma) { const k = nhomOf(r.pk); const o = g.get(k) || { nhom: k, so_ma: 0, sl: 0, dt: 0 }; o.so_ma++; o.sl += r.sl; o.dt += r.dt; g.set(k, o); }
  const order = [...NHOM, 'Khác'];
  return order.map((k) => g.get(k)).filter(Boolean);
}
const KHO = `f.kho NOT IN (SELECT kho FROM vietnam.kho_loai_tru) AND NOT (coalesce(f.kho,'') ~* 'chế[[:space:]]*tác|che[[:space:]]*tac')`;
const CT = `coalesce(d.ten_san_pham,'') ~* 'ch[ếe][[:space:]]*t[áa]c'`;

// số lượng (nhập): loại chế tác + vật tư + dịch vụ + mã trung gian + đá quý + phụ kiện/đá lọt
const JEWELRY = `bông[[:space:]]*tai|nhẫn|dây[[:space:]]*chuyền|lắc|mặt[[:space:]]*dây|charm|vòng|kiềng`;
const WHERE_SL = `d.loai_ma='Sản phẩm' AND NOT ${CT}
  AND coalesce(d.phan_khuc,'') NOT IN ('Dịch vụ/Đặt hàng','Mã trung gian','Xi') AND coalesce(d.chung_loai,'')<>'Đá quý'
  AND coalesce(d.chung_loai,'')<>'Chốt bông tai'
  AND NOT (coalesce(d.chung_loai,'')='Các sản phẩm khác' AND coalesce(d.ten_san_pham,'') !~* '${JEWELRY}')
  AND coalesce(d.ten_san_pham,'') NOT ILIKE '%hộp%' AND coalesce(d.ten_san_pham,'') NOT ILIKE '%khăn%' AND coalesce(d.ten_san_pham,'') NOT ILIKE '%nước rửa%'
  AND coalesce(d.ten_san_pham,'') NOT ILIKE '%túi%' AND coalesce(d.ten_san_pham,'') NOT ILIKE '%đo ni%' AND coalesce(d.ten_san_pham,'') NOT ILIKE '%giấy đảm bảo%'
  AND coalesce(d.ten_san_pham,'') NOT ILIKE '%nút bông tai%' AND coalesce(d.ten_san_pham,'') NOT ILIKE '%đánh sáng%' AND coalesce(d.ten_san_pham,'') NOT ILIKE '%dịch vụ%'`;
// chế tác: tên có "chế tác"
const WHERE_CT = `d.loai_ma='Sản phẩm' AND ${CT}`;

async function layBucket(where) {
  const thang = await dbQuery(`SELECT to_char(f.ngay,'YYYY-MM') ym,
      sum(f.so_luong)::float sl, sum(f.order_revenue_vnd)::float dt, sum(f.don_chot)::float don, count(distinct f.spu_key)::int so_ma
    FROM vietnam.fact_doanh_thu_moi_nhat f JOIN vietnam.dim_spu d ON d.spu_key=f.spu_key
    WHERE f.ngay BETWEEN '${LO}' AND '${HI}' AND ${KHO} AND ${where} GROUP BY 1 ORDER BY 1`);
  const ma = await dbQuery(`SELECT f.spu_key, max(d.ten_san_pham) ten, max(d.chung_loai) cl, max(d.phan_khuc) pk,
      sum(f.so_luong)::float sl, sum(f.order_revenue_vnd)::float dt, sum(f.don_chot)::float don
    FROM vietnam.fact_doanh_thu_moi_nhat f JOIN vietnam.dim_spu d ON d.spu_key=f.spu_key
    WHERE f.ngay BETWEEN '${LO}' AND '${HI}' AND ${KHO} AND ${where}
    GROUP BY 1 HAVING sum(f.order_revenue_vnd)<>0 OR sum(f.so_luong)<>0 ORDER BY 6 DESC`);
  return { thang: thang.rows, ma: ma.rows };
}

// đặt định dạng #,##0 cho các cột (0-based) từ dòng dữ liệu trở đi
function fmtCols(ws, cols, firstRow, lastRow) {
  for (let R = firstRow; R <= lastRow; R++) for (const C of cols) {
    const ref = XLSX.utils.encode_cell({ r: R, c: C });
    if (ws[ref] && ws[ref].t === 'n') ws[ref].z = '#,##0';
  }
}
// format MỌI ô số trong sheet thành #,##0
function fmtAll(ws) {
  const rng = XLSX.utils.decode_range(ws['!ref']);
  for (let R = rng.s.r; R <= rng.e.r; R++) for (let C = rng.s.c; C <= rng.e.c; C++) {
    const ref = XLSX.utils.encode_cell({ r: R, c: C });
    if (ws[ref] && ws[ref].t === 'n') ws[ref].z = '#,##0';
  }
}

// Sheet Dashboard: biểu đồ thanh vẽ bằng ký tự █ (co giãn theo giá trị)
function dashboard({ thang, ma }, tieuDe) {
  const byYm = new Map(thang.map((r) => [r.ym, r]));
  const months = MONTHS.map((ym) => byYm.get(ym) || { ym, sl: 0, dt: 0 });
  const bar = (v, max, n = 36) => '█'.repeat(Math.max(v > 0 ? 1 : 0, Math.round((v / (max || 1)) * n)));
  const maxDt = Math.max(...months.map((m) => m.dt), 1);
  const maxSl = Math.max(...months.map((m) => m.sl), 1);
  const tDt = months.reduce((a, m) => a + m.dt, 0);
  const tSl = months.reduce((a, m) => a + m.sl, 0);
  const best = months.reduce((a, m) => (m.dt > a.dt ? m : a), months[0]);

  const A = [];
  A.push([tieuDe + ' — DASHBOARD (doanh thu chốt 2026)']);
  A.push([]);
  A.push(['Tổng doanh thu', r0(tDt), '', 'Tháng DT cao nhất', mLabel(best.ym)]);
  A.push(['Tổng số lượng', r0(tSl), '', 'DT bình quân/sp', r0(tSl ? tDt / tSl : 0)]);
  A.push(['Số mã bán', ma.length]);
  A.push([]);
  A.push(['DOANH THU THEO THÁNG']);
  A.push(['Tháng', 'Doanh thu', '', 'Biểu đồ']);
  for (const m of months) A.push([mLabel(m.ym), r0(m.dt), '', bar(m.dt, maxDt)]);
  A.push([]);
  A.push(['SỐ LƯỢNG THEO THÁNG']);
  A.push(['Tháng', 'Số lượng', '', 'Biểu đồ']);
  for (const m of months) A.push([mLabel(m.ym), r0(m.sl), '', bar(m.sl, maxSl)]);
  A.push([]);
  A.push(['PHÂN NHÓM 30 NGÀY (chốt 19/12)']);
  A.push(['Nhóm', 'Số mã', 'Doanh thu', 'Biểu đồ (DT)']);
  const nhom = gomNhom(ma); const maxN = Math.max(...nhom.map((n) => n.dt), 1);
  for (const n of nhom) A.push([n.nhom, n.so_ma, r0(n.dt), bar(n.dt, maxN)]);
  A.push([]);
  A.push(['TOP 10 MÃ THEO DOANH THU']);
  A.push(['Mã gốc', 'Tên sản phẩm', 'Doanh thu', 'Biểu đồ']);
  const top = ma.slice(0, 10); const maxMa = Math.max(...top.map((r) => r.dt), 1);
  for (const r of top) A.push([r.spu_key, (r.ten || '').slice(0, 42), r0(r.dt), bar(r.dt, maxMa)]);

  const ws = XLSX.utils.aoa_to_sheet(A);
  fmtAll(ws);
  ws['!cols'] = [{ wch: 18 }, { wch: 44 }, { wch: 2 }, { wch: 44 }, { wch: 14 }];
  return ws;
}

function wb({ thang, ma }, tieuDe) {
  const byYm = new Map(thang.map((r) => [r.ym, r]));
  const th = [[tieuDe + ' — TỔNG HỢP THEO THÁNG (doanh thu chốt, 2026)'],
    ['SL = số sản phẩm bán (lấy từ doanh thu chốt) · DT = doanh thu chốt (VNĐ) · DT/sp = doanh thu bình quân mỗi sản phẩm.'],
    ['Tháng', 'Số lượng', 'Doanh thu', 'Số mã', 'DT/sp']];
  let tSl = 0, tDt = 0;
  for (const ym of MONTHS) {
    const r = byYm.get(ym); if (!r) { th.push([mLabel(ym), 0, 0, 0, 0]); continue; }
    th.push([mLabel(ym), r0(r.sl), r0(r.dt), r0(r.so_ma), r0(r.sl ? r.dt / r.sl : 0)]);
    tSl += r.sl; tDt += r.dt;
  }
  th.push([]);
  th.push(['TỔNG', r0(tSl), r0(tDt), '', r0(tSl ? tDt / tSl : 0)]);

  // Tổng hợp theo phân nhóm 30 ngày
  const nhom = gomNhom(ma);
  const pn = [[tieuDe + ' — TỔNG HỢP THEO PHÂN NHÓM (số bán 30 ngày, chốt 19/12)'],
    ['Nhóm cố định theo lượng bán 30 ngày: Bán chạy ≥30 · Bán thường 10–29 · Bán chậm 1–9 · Tồn xấu (còn tồn, không bán) · Hàng mới.'],
    ['Phân nhóm', 'Số mã', 'Số lượng', 'Doanh thu', '% DT']];
  for (const n of nhom) pn.push([n.nhom, n.so_ma, r0(n.sl), r0(n.dt), (tDtAll(ma) ? n.dt / tDtAll(ma) : 0)]);
  pn.push([]);
  pn.push(['TỔNG', ma.length, r0(ma.reduce((a, r) => a + r.sl, 0)), r0(tDtAll(ma)), 1]);

  const ct = [[tieuDe + ' — CHI TIẾT THEO MÃ (cả năm, sắp theo doanh thu giảm dần)'],
    ['Mã doanh thu cao & số lượng lớn nằm trên cùng. Phân nhóm = xếp loại theo số bán 30 ngày (chốt 19/12).'],
    ['#', 'Mã gốc', 'Tên sản phẩm', 'Chủng loại', 'Phân nhóm 30 ngày', 'Số lượng', 'Doanh thu', 'DT/sp']];
  ma.forEach((r, i) => ct.push([i + 1, r.spu_key, r.ten || '', r.cl || '', nhomOf(r.pk), r0(r.sl), r0(r.dt), r0(r.sl ? r.dt / r.sl : 0)]));

  const wsTh = XLSX.utils.aoa_to_sheet(th);
  fmtCols(wsTh, [1, 2, 3, 4], 3, th.length - 1);
  wsTh['!cols'] = [{ wch: 10 }, { wch: 12 }, { wch: 16 }, { wch: 8 }, { wch: 14 }];
  const wsPn = XLSX.utils.aoa_to_sheet(pn);
  fmtCols(wsPn, [1, 2, 3], 3, pn.length - 1);
  for (let R = 3; R <= pn.length - 1; R++) { const ref = XLSX.utils.encode_cell({ r: R, c: 4 }); if (wsPn[ref] && wsPn[ref].t === 'n') wsPn[ref].z = '0.0%'; }
  wsPn['!cols'] = [{ wch: 18 }, { wch: 10 }, { wch: 12 }, { wch: 16 }, { wch: 9 }];
  const wsCt = XLSX.utils.aoa_to_sheet(ct);
  fmtCols(wsCt, [5, 6, 7], 3, ct.length - 1);
  wsCt['!cols'] = [{ wch: 5 }, { wch: 12 }, { wch: 52 }, { wch: 14 }, { wch: 16 }, { wch: 10 }, { wch: 16 }, { wch: 14 }];

  const wbk = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wbk, dashboard({ thang, ma }, tieuDe), 'Dashboard');
  XLSX.utils.book_append_sheet(wbk, wsTh, 'Tổng hợp tháng');
  XLSX.utils.book_append_sheet(wbk, wsPn, 'Phân nhóm 30 ngày');
  XLSX.utils.book_append_sheet(wbk, wsCt, 'Chi tiết mã');
  return { wbk, tSl, tDt, nMa: ma.length };
}

async function main() {
  if (!fs.existsSync(OUT_DIR)) fs.mkdirSync(OUT_DIR, { recursive: true });
  for (const b of [
    { where: WHERE_SL, tieuDe: 'ĐƠN HÀNG SỐ LƯỢNG (NHẬP)', file: 'Don_hang_so_luong_2026_v4.xlsx' },
    { where: WHERE_CT, tieuDe: 'ĐƠN CHẾ TÁC (XƯỞNG)', file: 'Don_che_tac_2026_v4.xlsx' },
  ]) {
    const data = await layBucket(b.where);
    const { wbk, tSl, tDt, nMa } = wb(data, b.tieuDe);
    const out = path.join(OUT_DIR, b.file);
    XLSX.writeFile(wbk, out);
    console.log(`${b.tieuDe}: ${nMa} mã | SL ${r0(tSl)} | DT ${(tDt / 1e9).toFixed(2)} tỷ -> ${b.file}`);
  }
}
module.exports = { wb, MONTHS, mLabel, r0, NHOM, nhomOf, OUT_DIR };
if (require.main === module) {
  runWithSchema('vietnam', main).then(() => process.exit(0)).catch((e) => { console.error('FATAL', e.stack || e.message); process.exit(1); });
}
