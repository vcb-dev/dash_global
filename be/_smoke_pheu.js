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
  ...loadEnv(path.join(__dirname, '.env')),
  ...loadEnv(path.join(__dirname, '..', '.env')),
};

(async () => {
  const base = 'http://localhost:3847';
  const login = await fetch(`${base}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'DashGlobal2026' }),
  });
  const loginBody = await login.json();
  if (!login.ok) throw new Error(`login ${login.status} ${JSON.stringify(loginBody)}`);
  const cookie = login.headers.getSetCookie?.()?.join('; ') || login.headers.get('set-cookie') || '';
  const token = loginBody.token || loginBody.access_token;
  const headers = { Cookie: cookie };
  if (token) headers.Authorization = `Bearer ${token}`;

  const q = 'from=2026-11-01&to=2026-11-28';
  const res = await fetch(`${base}/api/pheu-doanh-thu?${q}`, { headers });
  const data = await res.json();
  if (!res.ok) throw new Error(`pheu ${res.status} ${JSON.stringify(data)}`);
  console.log('kpi', data.kpi);
  console.log('funnel', data.funnel);
  console.log('note', data.note);
  console.log(
    'byKho',
    (data.byKho || []).map((r) => ({
      kho: r.kho,
      dt_chot: Math.round(r.dt_chot),
      dt_xuat: Math.round(r.dt_xuat),
      dt_tc: Math.round(r.dt_thanh_cong),
    }))
  );

  const { Client } = require('./node_modules/pg');
  const c = new Client({
    connectionString: ENV.SUPABASE_DB_URL,
    ssl: { rejectUnauthorized: false },
  });
  await c.connect();
  const r = await c.query(`
    SELECT kho,
      round(avg(tong_sau_giam) FILTER (WHERE tong_sau_giam > 0))::bigint AS avg_don,
      round(percentile_cont(0.5) WITHIN GROUP (ORDER BY tong_sau_giam) FILTER (WHERE tong_sau_giam > 0))::bigint AS p50,
      round(max(tong_sau_giam))::bigint AS max_don,
      count(*) FILTER (WHERE ngay_xuat BETWEEN '2026-11-01' AND '2026-11-28')::int AS n_xuat_t11,
      round(sum(tong_sau_giam) FILTER (WHERE ngay_xuat BETWEEN '2026-11-01' AND '2026-11-28'))::bigint AS dt_xuat_t11,
      round(sum(tong_sau_giam) FILTER (WHERE ngay_thanh_cong BETWEEN '2026-11-01' AND '2026-11-28'))::bigint AS dt_tc_t11
    FROM global.fact_don_hang_moi_nhat
    GROUP BY 1 ORDER BY 1`);
  console.log('db by kho', r.rows);
  await c.end();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
