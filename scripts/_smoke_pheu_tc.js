/**
 * Smoke Phễu TC qua HTTP sau restart BE.
 * Usage: node scripts/_smoke_pheu_tc.js
 */
const fs = require('fs');
const path = require('path');

function loadEnv(p) {
  const e = {};
  if (!fs.existsSync(p)) return e;
  fs.readFileSync(p, 'utf8')
    .split(/\r?\n/)
    .forEach((l) => {
      const m = l.match(/^\s*([^#=]+)=(.*)$/);
      if (m) e[m[1].trim()] = m[2].trim();
    });
  return e;
}

const ENV = loadEnv(path.join(__dirname, '..', 'be', '.env'));
const auth = String(ENV.AUTH_USERS || 'admin:admin')
  .split('|')[0]
  .split(':');
const [username, password] = auth;

(async () => {
  const base = 'http://localhost:3847';
  const login = await fetch(`${base}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  const loginBody = await login.json();
  if (!login.ok) throw new Error(`login ${login.status}`);
  const cookie = login.headers.getSetCookie?.()?.join('; ') || login.headers.get('set-cookie') || '';
  const headers = { Cookie: cookie };
  if (loginBody.token) headers.Authorization = `Bearer ${loginBody.token}`;

  const q = 'from=2026-11-01&to=2026-11-26&do_theo=phat_sinh';
  const res = await fetch(`${base}/api/pheu-doanh-thu?${q}`, { headers });
  const data = await res.json();
  if (!res.ok) throw new Error(`pheu ${res.status}`);
  const b = data.bridge_xuat_tc || {};
  const xuat = b.xuat_trong_ky || {};
  const plus = b.xuat_truoc_tc_trong_ky || {};
  const minus = b.xuat_trong_ky_chua_tc || {};
  const tc = b.tc_trong_ky || {};
  const expectDon = (xuat.don || 0) + (plus.don || 0) - (minus.don || 0);
  console.log({
    kpi_tc_don: data.kpi?.don_thanh_cong,
    kpi_tc_dt: Math.round(data.kpi?.dt_thanh_cong || 0),
    plus_don: plus.don,
    minus_don: minus.don,
    xuat_don: xuat.don,
    bridge_tc_don: tc.don,
    identity_don: expectDon,
    match: expectDon === data.kpi?.don_thanh_cong && expectDon === tc.don,
    ty_le_tc_xuat: data.kpi?.ty_le_tc_xuat,
  });
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
