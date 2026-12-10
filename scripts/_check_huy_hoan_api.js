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

const ENV = { ...loadEnv(path.join(__dirname, '..', 'be', '.env')) };
const pass = (ENV.AUTH_USERS || 'admin:x').split('|')[0].split(':')[1];

(async () => {
  const base = 'http://localhost:3847';
  const login = await fetch(`${base}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: pass }),
  });
  const body = await login.json();
  if (!login.ok) throw new Error(`login ${login.status}`);
  const headers = {};
  if (body.token) headers.Authorization = `Bearer ${body.token}`;
  const ck = login.headers.getSetCookie?.()?.join('; ') || login.headers.get('set-cookie');
  if (ck) headers.Cookie = ck;

  for (const kho of ['All', 'KHO THÁI LAN', 'KHO NHẬT BẢN']) {
    const q = `from=2026-11-01&to=2026-11-26&kho=${encodeURIComponent(kho)}`;
    const res = await fetch(`${base}/api/phan-tich-dt?${q}`, { headers });
    const d = await res.json();
    if (!res.ok) throw new Error(`api ${res.status}`);
    const t = d.van_hanh?.tra_hang || {};
    const pct = (a, b) => (b ? (a - b) / b : null);
    console.log(kho, {
      huy: t.don_huy,
      huy_truoc: t.don_huy_truoc,
      pct_huy: pct(t.don_huy, t.don_huy_truoc),
      hoan: t.don_hoan,
      hoan_truoc: t.don_hoan_truoc,
      pct_hoan: pct(t.don_hoan, t.don_hoan_truoc),
      days: d.days,
      prev: `${d.prevFrom}..${d.prevTo}`,
    });
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
