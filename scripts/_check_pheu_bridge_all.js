const path = require('path');
const queries = require(path.join(__dirname, '..', 'be', 'lib', 'queries'));

function round(n) {
  return Math.round(Number(n) || 0);
}

(async () => {
  for (const kho of ['All', 'KHO NHẬT BẢN', 'KHO THÁI LAN']) {
    const a = await queries.pheoDoanhThu({
      from: '2026-11-01',
      to: '2026-11-26',
      kho,
      do_theo: 'phat_sinh',
    });
    const b = a.bridge_xuat_tc;
    const xuat = b.xuat_trong_ky;
    const plus = b.xuat_truoc_tc_trong_ky;
    const minus = b.xuat_trong_ky_chua_tc;
    const tc = b.tc_trong_ky;
    const expectDt = xuat.dt + plus.dt - minus.dt;
    const expectDon = xuat.don + plus.don - minus.don;
    const split = a.funnel_split?.stages || [];
    const chot = split.find((s) => s.key === 'chot');
    const xuatS = split.find((s) => s.key === 'xuat');
    console.log(kho, {
      kpi_tc_don: a.kpi.don_thanh_cong,
      bridge_tc_don: tc.don,
      plus_don: plus.don,
      identity_don: expectDon,
      match_don: expectDon === tc.don && expectDon === a.kpi.don_thanh_cong,
      identity_dt_ok: Math.abs(expectDt - tc.dt) < 1,
      kpi_tc_dt: round(a.kpi.dt_thanh_cong),
      chot_don: chot?.don,
      chua_xuat: chot?.side?.don,
      xuat_tu_chot: xuatS?.within?.don,
    });
  }
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
