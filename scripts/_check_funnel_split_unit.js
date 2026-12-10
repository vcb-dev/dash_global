const path = require('path');
const queries = require(path.join(__dirname, '..', 'be', 'lib', 'queries'));

(async () => {
  const a = await queries.pheoDoanhThu({
    from: '2026-11-01',
    to: '2026-11-26',
    kho: 'All',
    do_theo: 'phat_sinh',
  });
  const stages = a.funnel_split?.stages || [];
  const chot = stages.find((s) => s.key === 'chot');
  const xuat = stages.find((s) => s.key === 'xuat');
  const tc = stages.find((s) => s.key === 'thanh_cong');
  const expectXuatTuChot = (chot?.don || 0) - (chot?.side?.don || 0);
  console.log({
    kpi_chot_product: a.kpi.don_chot,
    funnel_chot_don: chot?.don,
    chua_xuat: chot?.side?.don,
    xuat_tu_chot: xuat?.within?.don,
    expect_xuat_tu_chot: expectXuatTuChot,
    match_chot_unit: expectXuatTuChot === (xuat?.within?.don || 0),
    xuat_don: xuat?.don,
    xuat_within: xuat?.within?.don,
    xuat_carry: xuat?.carry?.don,
    chua_tc_side: xuat?.side?.don,
    tc_don: tc?.don,
    from: a.funnel_split?.from,
  });
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
