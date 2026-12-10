const fs = require('fs');
const path = require('path');

function loadEnv(p) {
  const e = { ...process.env };
  if (!fs.existsSync(p)) return e;
  fs.readFileSync(p, 'utf8')
    .split(/\r?\n/)
    .forEach((l) => {
      const m = l.match(/^\s*([^#=]+)=(.*)$/);
      if (m && e[m[1].trim()] === undefined) e[m[1].trim()] = m[2].trim();
    });
  return e;
}

const ENV = {
  ...loadEnv(path.join(__dirname, '..', 'be', '.env')),
  ...loadEnv(path.join(__dirname, '..', '.env')),
};

(async () => {
  const base = 'http://localhost:3847';
  const login = await fetch(`${base}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'Vienchibao@6688' }),
  });
  const body = await login.json();
  if (!login.ok) throw new Error(`login ${login.status}`);
  const headers = {};
  if (body.token) headers.Authorization = `Bearer ${body.token}`;
  const ck = login.headers.getSetCookie?.()?.join('; ') || login.headers.get('set-cookie');
  if (ck) headers.Cookie = ck;

  for (const range of [
    { from: '2026-11-01', to: '2026-11-26' },
    { from: '2026-11-01', to: '2026-11-28' },
  ]) {
    console.log('---', range.from, range.to);
    for (const kho of ['KHO NHẬT BẢN', 'KHO THÁI LAN']) {
      const q = `from=${range.from}&to=${range.to}&kho=${encodeURIComponent(kho)}`;
      const res = await fetch(`${base}/api/pheu-doanh-thu?${q}`, { headers });
      const d = await res.json();
      if (!res.ok) throw new Error(`pheu ${res.status} ${JSON.stringify(d)}`);
      const k = d.kpi || {};
      console.log(kho, {
        dt_tc: Math.round(k.dt_thanh_cong || 0),
        don_tc: k.don_thanh_cong || 0,
      });
    }
  }

  const { Client } = require(path.join(__dirname, '..', 'be', 'node_modules', 'pg'));
  const c = new Client({
    connectionString: ENV.SUPABASE_DB_URL,
    ssl: { rejectUnauthorized: false },
  });
  await c.connect();
  const r = await c.query(`
    WITH odc AS (
      SELECT ct.order_id,
        sum(greatest(coalesce(ct.so_luong,0)*coalesce(ct.gia_niem_yet,0)-coalesce(ct.tong_giam_dong,0),0))::float AS rev_all,
        sum(greatest(coalesce(ct.so_luong,0)*coalesce(ct.gia_niem_yet,0)-coalesce(ct.tong_giam_dong,0),0))
          FILTER (WHERE coalesce(d.phan_khuc,'') <> 'Dịch vụ/Đặt hàng'
            AND coalesce(d.loai_tru_doanh_thu,false)=false
            AND upper(coalesce(ct.spu_key,'')) NOT IN ('C500391')
            AND coalesce(d.ten_san_pham,'') !~* 'b[oộ][[:space:]]*đo[[:space:]]*ni|bo[[:space:]]*do[[:space:]]*ni')::float AS rev_ok
      FROM global.fact_don_hang_ct_moi_nhat ct
      LEFT JOIN global.dim_spu d ON d.spu_key = ct.spu_key
      GROUP BY ct.order_id
    )
    SELECT
      round(sum(o.tong_sau_giam)) AS tc_raw,
      round(sum(CASE WHEN coalesce(odc.rev_all,0)>0 THEN o.tong_sau_giam*(odc.rev_ok/odc.rev_all) ELSE o.tong_sau_giam END)) AS tc_excl_dv,
      count(*)::int AS don,
      round(sum(o.tong_sau_giam) FILTER (WHERE o.ngay_thanh_cong BETWEEN '2026-11-01' AND '2026-11-28')) AS overlap_ngay_tc
    FROM global.fact_don_hang_moi_nhat o
    LEFT JOIN odc ON odc.order_id = o.order_id
    WHERE o.kho = 'KHO NHẬT BẢN'
      AND o.ngay BETWEEN '2026-11-01' AND '2026-11-28'
      AND o.trang_thai_ten = 'delivered'`);
  console.log('JP TC DB created+delivered', r.rows[0]);

  const old = await c.query(`
    SELECT round(sum(tong_sau_giam)) AS tc_by_ngay_tc, count(*)::int AS don
    FROM global.fact_don_hang_moi_nhat
    WHERE kho = 'KHO NHẬT BẢN'
      AND ngay_thanh_cong BETWEEN '2026-11-01' AND '2026-11-28'`);
  console.log('JP TC DB old ngay_thanh_cong', old.rows[0]);

  const sl = await c.query(`
    SELECT
      coalesce(sum(f.so_luong),0)::float AS sl_all,
      coalesce(sum(f.so_luong) FILTER (
        WHERE coalesce(d.phan_khuc,'') <> 'Dịch vụ/Đặt hàng'
          AND coalesce(d.loai_tru_doanh_thu,false)=false
          AND upper(coalesce(d.spu_key,'')) NOT IN ('C500391')
          AND coalesce(d.ten_san_pham,'') !~* 'b[oộ][[:space:]]*đo[[:space:]]*ni|bo[[:space:]]*do[[:space:]]*ni'
      ),0)::float AS sl_excl_dv
    FROM global.fact_doanh_thu_moi_nhat f
    LEFT JOIN global.dim_spu d ON d.spu_key = f.spu_key
    WHERE f.ngay BETWEEN '2026-11-01' AND '2026-11-28'
      AND f.kho = 'KHO NHẬT BẢN'`);
  console.log('JP SL chot 1-28', sl.rows[0]);
  await c.end();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
