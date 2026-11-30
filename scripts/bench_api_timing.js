/** Đo thời gian overview / phễu / filters (local BE + DB). */
const path = require('path');
const fs = require('fs');

function loadEnv() {
  const p = path.join(__dirname, '..', 'be', '.env');
  const env = { ...process.env };
  if (fs.existsSync(p)) {
    fs.readFileSync(p, 'utf8').split(/\r?\n/).forEach((l) => {
      const m = l.match(/^\s*([^#=]+)=(.*)$/);
      if (m && env[m[1].trim()] === undefined) env[m[1].trim()] = m[2].trim();
    });
  }
  return env;
}
Object.assign(process.env, loadEnv());

const queries = require('../be/lib/queries');

async function time(label, fn) {
  const t0 = Date.now();
  await fn();
  const ms = Date.now() - t0;
  console.log(`${label}: ${ms}ms`);
  return ms;
}

(async () => {
  const q = { from: '2026-11-01', to: '2026-11-26', kho: 'All' };
  await time('filters', () => queries.filterOptions());
  await time('overview', () => queries.overview(q));
  await time('pheu phat_sinh', () => queries.pheoDoanhThu({ ...q, do_theo: 'phat_sinh' }));
  await time('overview (2nd/cache cold BE)', () => queries.overview(q));
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
