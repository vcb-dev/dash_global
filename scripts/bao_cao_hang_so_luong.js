/**
 * Báo cáo "Hàng số lượng" 2026 — 3 tháng đầu (T1–T3) vs 3 tháng cuối (T10–T12).
 * Nguồn (đã chốt với DA):
 *  - Số lượng bán + phân 4 nhóm: TẤT CẢ đơn (fact_order_line, trừ hủy/hoàn toàn bộ) — như báo cáo gốc.
 *  - Doanh thu: "doanh thu chốt" của dashboard app (fact_doanh_thu_moi_nhat).
 *  - Tồn cuối kỳ: snapshot fact_ton_kho_moi_nhat (31/1,28/2,31/3,31/10,30/11,17/12).
 *  - Loại trừ: kho_loai_tru + Kho Chế tác-Mẫu; dim_spu (Dịch vụ/Mã trung gian/Đá quý);
 *    tên có (chế tác)/hộp/khăn/nước rửa/túi/đo ni/giấy đảm bảo/đánh sáng/nút bông tai.
 * Xuất: bao_cao/Hang_so_luong_2026.xlsx + bao_cao/Bao_cao_hang_so_luong_2026.html
 *
 * Chạy:  node scripts/bao_cao_hang_so_luong.js
 */
const fs = require('fs');
const path = require('path');
const XLSX = require('xlsx');
const { dbQuery, runWithSchema } = require('../be/lib/db');

const OUT_DIR = path.join(__dirname, '..', 'bao_cao');
const SNAP_DAU = '2026-03-31';
const SNAP_CUOI = '2026-12-17';
const SNAPS = ['2026-01-31', '2026-02-28', '2026-03-31', '2026-10-31', '2026-11-30', '2026-12-17'];
const MONTHS = [
  { ym: '2026-01', nhan: 'T1', lo: '2026-01-01', hi: '2026-01-31', snap: '2026-01-31', grp: 'dau' },
  { ym: '2026-02', nhan: 'T2', lo: '2026-02-01', hi: '2026-02-28', snap: '2026-02-28', grp: 'dau' },
  { ym: '2026-03', nhan: 'T3', lo: '2026-03-01', hi: '2026-03-31', snap: '2026-03-31', grp: 'dau' },
  { ym: '2026-10', nhan: 'T10', lo: '2026-10-01', hi: '2026-10-31', snap: '2026-10-31', grp: 'cuoi' },
  { ym: '2026-11', nhan: 'T11', lo: '2026-11-01', hi: '2026-11-30', snap: '2026-11-30', grp: 'cuoi' },
  { ym: '2026-12', nhan: 'T12', lo: '2026-12-01', hi: '2026-12-17', snap: '2026-12-17', grp: 'cuoi' },
];
const DIV = { dau: 3, cuoi: 2 + 17 / 31 };
const CL_MAP = { N: 'Nhẫn', B: 'Bông tai', D: 'Dây chuyền', L: 'Lắc tay', M: 'Mặt dây', C: 'Charm', K: 'Kiềng', G: 'Đá quý', V: 'Vòng', O: 'Chốt bông tai' };
const clOf = (spu) => CL_MAP[(spu || '').charAt(0).toUpperCase()] || 'Khác';
const nhomOf = (tb, ton) => (tb >= 30 ? 'Bán chạy' : tb >= 10 ? 'Bán thường' : tb >= 1 ? 'Bán chậm' : ton > 0 ? 'Tồn xấu' : null);

const DIM = `
  d.loai_ma = 'Sản phẩm'
  AND coalesce(d.phan_khuc,'') NOT IN ('Dịch vụ/Đặt hàng','Mã trung gian')
  AND coalesce(d.chung_loai,'') <> 'Đá quý'
  AND coalesce(d.ten_san_pham,'') !~* '\\([[:space:]]*ch[ếe][[:space:]]*t[áa]c[[:space:]]*\\)'
  AND coalesce(d.ten_san_pham,'') NOT ILIKE '%hộp%' AND coalesce(d.ten_san_pham,'') NOT ILIKE '%khăn%'
  AND coalesce(d.ten_san_pham,'') NOT ILIKE '%nước rửa%' AND coalesce(d.ten_san_pham,'') NOT ILIKE '%túi%'
  AND coalesce(d.ten_san_pham,'') NOT ILIKE '%đo ni%' AND coalesce(d.ten_san_pham,'') NOT ILIKE '%giấy đảm bảo%'
  AND coalesce(d.ten_san_pham,'') NOT ILIKE '%đánh sáng%' AND coalesce(d.ten_san_pham,'') NOT ILIKE '%nút bông tai%'`;
const KHO_TON = `t.kho NOT IN (SELECT kho FROM vietnam.kho_loai_tru) AND NOT (coalesce(t.kho,'') ~* 'chế[[:space:]]*tác|che[[:space:]]*tac')`;
const LOC_OK = `coalesce(loc.name,'') NOT IN (SELECT kho FROM vietnam.kho_loai_tru) AND NOT (coalesce(loc.name,'') ~* 'chế[[:space:]]*tác|che[[:space:]]*tac')`;
const ORDER_OK = `o.ngay_huy IS NULL AND o.ngay_hoan IS NULL`;

async function layDuLieu() {
  // 1) SL gộp theo SPU theo tháng
  const sales = await dbQuery(`
    SELECT split_part(ol.sku,'-',1) spu, to_char(ol.date_key,'YYYY-MM') ym, sum(ol.quantity)::float sl
    FROM vietnam.fact_order_line ol
    JOIN vietnam.fact_order o ON o.order_key=ol.order_key
    JOIN vietnam.dim_spu d ON d.spu_key=ol.spu
    LEFT JOIN vietnam.dim_location loc ON loc.location_key=ol.location_key
    WHERE (ol.date_key BETWEEN '2026-01-01' AND '2026-03-31' OR ol.date_key BETWEEN '2026-10-01' AND '2026-12-17')
      AND ${ORDER_OK} AND ${DIM} AND ${LOC_OK}
    GROUP BY 1,2`);
  // 1b) SL gộp window T12 30 ngày (18/11-17/12) cho phân nhóm theo tháng
  const salesT12 = await dbQuery(`
    SELECT split_part(ol.sku,'-',1) spu, sum(ol.quantity)::float sl
    FROM vietnam.fact_order_line ol
    JOIN vietnam.fact_order o ON o.order_key=ol.order_key
    JOIN vietnam.dim_spu d ON d.spu_key=ol.spu
    LEFT JOIN vietnam.dim_location loc ON loc.location_key=ol.location_key
    WHERE ol.date_key BETWEEN '2026-11-18' AND '2026-12-17' AND ${ORDER_OK} AND ${DIM} AND ${LOC_OK}
    GROUP BY 1`);
  // 2) Số đơn gộp + mã có bán theo tháng
  const donThang = await dbQuery(`
    SELECT to_char(ol.date_key,'YYYY-MM') ym, count(distinct ol.order_key)::int don,
           count(distinct split_part(ol.sku,'-',1))::int ma, sum(ol.quantity)::float sl
    FROM vietnam.fact_order_line ol
    JOIN vietnam.fact_order o ON o.order_key=ol.order_key
    JOIN vietnam.dim_spu d ON d.spu_key=ol.spu
    LEFT JOIN vietnam.dim_location loc ON loc.location_key=ol.location_key
    WHERE (ol.date_key BETWEEN '2026-01-01' AND '2026-03-31' OR ol.date_key BETWEEN '2026-10-01' AND '2026-12-17')
      AND ${ORDER_OK} AND ${DIM} AND ${LOC_OK}
    GROUP BY 1`);
  // 3) DT chốt (dashboard) theo SPU theo tháng
  const dt = await dbQuery(`
    SELECT split_part(f.sku,'-',1) spu, to_char(f.ngay,'YYYY-MM') ym, sum(f.order_revenue_vnd)::float dt
    FROM vietnam.fact_doanh_thu_moi_nhat f JOIN vietnam.dim_spu d ON d.spu_key=f.spu_key
    WHERE (f.ngay BETWEEN '2026-01-01' AND '2026-03-31' OR f.ngay BETWEEN '2026-10-01' AND '2026-12-17')
      AND f.kho NOT IN (SELECT kho FROM vietnam.kho_loai_tru)
      AND NOT (coalesce(f.kho,'') ~* 'chế[[:space:]]*tác|che[[:space:]]*tac') AND ${DIM}
    GROUP BY 1,2`);
  // 4) Tồn theo SPU theo snapshot
  const ton = await dbQuery(`
    SELECT split_part(t.sku,'-',1) spu, t.ngay::text ngay, sum(t.inventory_qty)::float sl, sum(t.inventory_value)::float gt
    FROM vietnam.fact_ton_kho_moi_nhat t JOIN vietnam.dim_spu d ON d.spu_key=t.spu_key
    WHERE t.ngay IN ('2026-01-31','2026-02-28','2026-03-31','2026-10-31','2026-11-30','2026-12-17')
      AND ${KHO_TON} AND ${DIM} AND t.inventory_qty>0
    GROUP BY 1,2`);
  // 5) Tên SP theo SPU (title mới nhất)
  const names = await dbQuery(`
    SELECT DISTINCT ON (spu) split_part(ol.sku,'-',1) spu, ol.title
    FROM vietnam.fact_order_line ol
    WHERE ol.title IS NOT NULL AND ol.title <> ''
    ORDER BY split_part(ol.sku,'-',1), ol.date_key DESC`);

  const S = new Map();
  const g = (k) => { if (!S.has(k)) S.set(k, { spu: k, name: '', cl: clOf(k), m: {}, t12_30d: 0, dt: {}, ton: {} }); return S.get(k); };
  for (const r of names.rows) g(r.spu).name = r.title;
  for (const r of sales.rows) g(r.spu).m[r.ym] = r.sl;
  for (const r of salesT12.rows) g(r.spu).t12_30d = r.sl;
  for (const r of dt.rows) g(r.spu).dt[r.ym] = r.dt;
  for (const r of ton.rows) g(r.spu).ton[r.ngay] = { sl: r.sl, gt: r.gt };
  const donByYm = {}; for (const r of donThang.rows) donByYm[r.ym] = r;
  return { S, donByYm };
}

// ---------- Tổng hợp theo kỳ ----------
function perSpuPeriod(s, grp) {
  const ms = MONTHS.filter((m) => m.grp === grp);
  const snapEnd = grp === 'dau' ? SNAP_DAU : SNAP_CUOI;
  let sl = 0, dt = 0;
  for (const m of ms) { sl += s.m[m.ym] || 0; dt += s.dt[m.ym] || 0; }
  const te = s.ton[snapEnd] || { sl: 0, gt: 0 };
  const tb = sl / DIV[grp];
  return { spu: s.spu, name: s.name, cl: s.cl, sl, dt, tb, tonSl: te.sl, tonGt: te.gt, nhom: nhomOf(tb, te.sl) };
}

function tongHop(S) {
  const kyDau = [], kyCuoi = [];
  for (const s of S.values()) {
    const a = perSpuPeriod(s, 'dau'); if (a.nhom) kyDau.push(a);
    const b = perSpuPeriod(s, 'cuoi'); if (b.nhom) kyCuoi.push(b);
  }
  return { kyDau, kyCuoi };
}

module.exports = { layDuLieu, tongHop, perSpuPeriod, MONTHS, SNAPS, DIV, clOf, nhomOf, OUT_DIR };

// ---------- Chạy trực tiếp: in kiểm tra ----------
if (require.main === module) {
  const ty = (x) => (Number(x) / 1e9).toFixed(2);
  runWithSchema('vietnam', async () => {
    const { S, donByYm } = await layDuLieu();
    console.log('Số SPU:', S.size);
    console.log('\nTHÁNG | Đơn | Mã | SL | DT(chốt)');
    for (const m of MONTHS) {
      const d = donByYm[m.ym] || {};
      let dtm = 0; for (const s of S.values()) dtm += s.dt[m.ym] || 0;
      console.log(`${m.nhan} | ${d.don} | ${d.ma} | ${Math.round(d.sl)} | ${ty(dtm)} tỷ`);
    }
    const { kyDau, kyCuoi } = tongHop(S);
    for (const [lbl, ky] of [['3 ĐẦU', kyDau], ['3 CUỐI', kyCuoi]]) {
      const c = { 'Bán chạy': 0, 'Bán thường': 0, 'Bán chậm': 0, 'Tồn xấu': 0 };
      for (const r of ky) c[r.nhom]++;
      console.log(`\n${lbl}: chạy ${c['Bán chạy']} | thường ${c['Bán thường']} | chậm ${c['Bán chậm']} | xấu ${c['Tồn xấu']} | tổng ${ky.length}`);
    }
  }).then(() => process.exit(0)).catch((e) => { console.error('FATAL', e.message); process.exit(1); });
}
