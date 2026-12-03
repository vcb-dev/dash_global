const fs = require('fs');
const path = require('path');

const env = {};
fs.readFileSync(path.join(__dirname, '.env'), 'utf8')
  .split(/\r?\n/)
  .forEach((l) => {
    const m = l.match(/^\s*([^#=]+)=(.*)$/);
    if (m) env[m[1].trim()] = m[2].trim();
  });

const authUser = String(env.AUTH_USERS || '')
  .split('|')[0]
  .split(':');
const username = authUser[0] || 'admin';
const password = authUser[1] || '';

(async () => {
  const login = await fetch('http://localhost:3847/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  const cookie = login.headers.getSetCookie?.()?.join('; ') || login.headers.get('set-cookie');
  const qs = 'from=2026-11-01&to=2026-11-25';
  const headers = { Cookie: cookie };
  const ov = await (await fetch(`http://localhost:3847/api/overview?${qs}`, { headers })).json();
  const pt = await (await fetch(`http://localhost:3847/api/phan-tich-dt?${qs}`, { headers })).json();
  console.log({
    overview_don: ov.kpi?.don,
    phanTich_don_chot: pt.van_hanh?.tra_hang?.don_chot,
    huy: pt.van_hanh?.tra_hang?.don_huy,
    hoan: pt.van_hanh?.tra_hang?.don_hoan,
  });
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
