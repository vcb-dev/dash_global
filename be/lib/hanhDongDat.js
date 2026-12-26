/**
 * Hành động tuần này: mã sắp hết đã đặt hàng chưa.
 *
 * - Mã «sắp hết» = tồn 0 hoặc tồn bán chưa đủ 15 ngày (cùng ngưỡng cảnh báo cũ của trang).
 * - «Đã đặt» = số đang về đủ bù phần thiếu để có 15 ngày bán. Việt Nam tính gộp các kho.
 *   Global: PO không ghi hàng về kho nào nên số đang về là chung, phải đủ bù cho cả Thái và Nhật.
 *   Hàng Sapo giữ cho Global (khoSapoGlobal.js) đủ bù thì báo «Có ở kho Global»: chuyển kho, không cần đặt.
 *   Dòng của chính kho Global là «Hàng dự trữ»: kho này không bán nên không tính là thiếu.
 * - Hàng chế tác làm theo đơn khách, mã ghi (Dừng bán) (Dừng nhập) (Hủy) (Đổi mã): không báo «Chưa đặt».
 */
const { dbQuery, currentSchema } = require('./db');
const queries = require('./queries');
const { tonKhoSapoGlobal } = require('./khoSapoGlobal');
const { KHO_GLOBAL_GOP } = require('./nguonTon');

const NGAY_DU = 15;
const THU_TU = { 'Chưa đặt': 0, 'Đặt chưa đủ': 1, 'Có ở kho Global': 2, 'Đã đặt': 3, 'Theo đơn khách': 4, 'Ngừng nhập': 5, 'Đủ hàng': 6, 'Hàng dự trữ': 7 };

const laCheTac = (ten) => /\(\s*ch[ếe]\s*t[áa]c\s*\)/i.test(String(ten || '').normalize('NFC'));
const laNgung = (ten) => /\(\s*(dừng(\s*(bán|nhập))?|h[uủ][yỷ]|đổi\s*mã)\s*\)/i.test(String(ten || '').normalize('NFC'));
const sapHet = (r) => r.canh_bao !== 'Còn hàng';
const canThem = (r) => Math.max(0, Math.ceil(((Number(r.sl_30) || 0) * NGAY_DU) / 30 - (Number(r.ton_sl) || 0)));
const moiDong = (d) => [...d.banChay.rows, ...d.banCham.rows, ...d.tonXau.rows];

function trangThai(r, thieuCaMa, khoSapo) {
  const ve = Number(r.dang_ve) || 0;
  if (r.phan_khuc === 'Tồn xấu') return ve > 0 ? 'Vẫn đang đặt' : 'Không đặt';
  if (r.kho === KHO_GLOBAL_GOP) return 'Hàng dự trữ';
  if (!sapHet(r)) return 'Đủ hàng';
  if (khoSapo > 0 && khoSapo >= thieuCaMa) return 'Có ở kho Global';
  if (ve <= 0) return laCheTac(r.ten_san_pham) ? 'Theo đơn khách' : laNgung(r.ten_san_pham) ? 'Ngừng nhập' : 'Chưa đặt';
  return ve + khoSapo >= thieuCaMa ? 'Đã đặt' : 'Đặt chưa đủ';
}

async function hanhDongDat(q = {}) {
  const data = await queries.hanhDong(q);
  if (!data.snap) return data;

  // Đang lọc kho / phân khúc thì vẫn phải tính phần thiếu của cả mã.
  const coLoc = [q.kho, q.phan_khuc].some((x) => x && x !== 'All');
  const laGlobal = currentSchema() === 'global';
  const [ca, po, sapo] = await Promise.all([
    coLoc ? queries.hanhDong({ ...q, kho: 'All', phan_khuc: 'All', ngay_snapshot: data.snap }) : data,
    dbQuery(
      `SELECT spu_key, min(han_giao)::text AS han,
              min(han_giao) < (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS qua_han
       FROM ${currentSchema()}.fact_po_moi_nhat WHERE coalesce(so_luong_con_thieu,0) > 0 GROUP BY 1`
    ),
    laGlobal
      ? tonKhoSapoGlobal(data.asOf).catch((e) => {
          console.error('[hanhDongDat] kho Sapo', e.message); // lỗi thì cảnh báo như khi chưa có 2 kho này
          return null;
        })
      : null,
  ]);
  const khoSapo = sapo ? new Map(sapo.rows.map((r) => [r.spu_key, r])) : null;
  const han = new Map(po.rows.map((r) => [r.spu_key, r]));
  // VN bán gộp các kho: lọc 1 kho thì vẫn xét tồn của cả mã, không báo thiếu khi kho khác còn hàng.
  const caMa = currentSchema() === 'vietnam' && coLoc ? new Map(moiDong(ca).map((r) => [r.spu_key, r])) : null;
  const thieu = new Map();
  for (const r of moiDong(ca)) if (sapHet(r) && r.kho !== KHO_GLOBAL_GOP) thieu.set(r.spu_key, (thieu.get(r.spu_key) || 0) + canThem(r));

  for (const k of ['banChay', 'banCham', 'tonXau']) {
    const pack = data[k];
    const dem = {};
    const veTheoMa = new Map();
    for (const r of pack.rows) {
      const t = thieu.get(r.spu_key) || 0;
      const goc = caMa?.get(r.spu_key) || r;
      const ks = khoSapo?.get(r.spu_key);
      const coSan = Math.max(0, ks?.sl || 0);
      r.dat = trangThai(goc, t, coSan);
      if (khoSapo) Object.assign(r, { kho_sapo: ks?.sl || 0, kho_sapo_vat: ks?.vat || 0, kho_sapo_kvat: ks?.khong_vat || 0 });
      r.dat_het = goc.ton_sl <= 0;
      r.dat_con = goc.cover_days;
      r.dat_thieu = r.dat === 'Đặt chưa đủ' ? t - r.dang_ve - coSan : 0;
      r.dat_han = han.get(r.spu_key)?.han || null;
      r.dat_qua_han = han.get(r.spu_key)?.qua_han || false;
      dem[r.dat] = (dem[r.dat] || 0) + 1;
      veTheoMa.set(r.spu_key, Number(r.dang_ve) || 0);
    }
    pack.dem_dat = dem;
    if (khoSapo) pack.total.kho_sapo = [...new Set(pack.rows.map((r) => r.spu_key))].reduce((s, m) => s + (khoSapo.get(m)?.sl || 0), 0);
    // Một mã nằm ở cả hai kho chỉ cộng hàng đang về một lần.
    pack.total.dang_ve = [...veTheoMa.values()].reduce((s, x) => s + x, 0);
    if (k !== 'tonXau') pack.rows.sort((a, b) => THU_TU[a.dat] - THU_TU[b.dat]); // cùng trạng thái: giữ thứ tự doanh thu
  }
  return data;
}

module.exports = { hanhDongDat };
