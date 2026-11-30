const path = require('path');
const queries = require(path.join(__dirname, '..', 'be', 'lib', 'queries'));

(async () => {
  const q = {
    from: '2026-11-01',
    to: '2026-11-26',
    kho: 'KHO NHẬT BẢN',
    do_theo: 'phat_sinh',
  };
  const a = await queries.pheoDoanhThu(q);
  const b = a.bridge_xuat_tc;
  console.log('phat_sinh kpi', {
    dt_xuat: a.kpi.dt_xuat,
    don_xuat: a.kpi.don_xuat,
    dt_tc: a.kpi.dt_thanh_cong,
    don_tc: a.kpi.don_thanh_cong,
    ty_le: a.kpi.ty_le_tc_xuat,
  });
  console.log('bridge', {
    xuat: b.xuat_trong_ky,
    plus: b.xuat_truoc_tc_trong_ky,
    minus: b.xuat_trong_ky_chua_tc,
    tc: b.tc_trong_ky,
  });
  console.log(
    'lead non-zero',
    (a.lead_time_xuat_tc || []).filter((r) => r.don > 0).slice(0, 8)
  );

  const c = await queries.pheoDoanhThu({ ...q, do_theo: 'nhom_don' });
  console.log('nhom_don kpi', {
    dt_chot: c.kpi.dt_chot,
    don_chot: c.kpi.don_chot,
    dt_xuat: c.kpi.dt_xuat,
    don_xuat: c.kpi.don_xuat,
    dt_tc: c.kpi.dt_thanh_cong,
    don_tc: c.kpi.don_thanh_cong,
    ty_le_tc_xuat: c.kpi.ty_le_tc_xuat,
    ty_le_ok: c.kpi.ty_le_tc_xuat == null || c.kpi.ty_le_tc_xuat <= 1.0001,
  });

  const orders = await queries.pheoOrders({
    ...q,
    bucket: 'xuat_truoc_tc_trong_ky',
  });
  console.log('orders xuat_truoc', orders.so_don, orders.rows?.[0]);
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
