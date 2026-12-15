const { runWithSchema } = require('../lib/db');
const queries = require('../lib/queries');

const q = {
  from: '2026-11-01',
  to: '2026-12-11',
};

async function timed(label, fn) {
  const t0 = Date.now();
  try {
    await fn();
    console.log(label, 'OK', Date.now() - t0, 'ms');
    return true;
  } catch (e) {
    console.log(label, 'FAIL', Date.now() - t0, 'ms', e.message?.slice(0, 120));
    return false;
  }
}

async function main() {
  console.log('Simulate FE burst (vietnam), range', q.from, '→', q.to);
  const t0 = Date.now();
  await runWithSchema('vietnam', async () => {
    await Promise.all([
      timed('filters', () => queries.filterOptions({})),
      timed('overview', () => queries.overview(q)),
      timed('phan-tich-dt', () => queries.phanTichDoanhThu(q)),
    ]);
  });
  console.log('burst total', Date.now() - t0, 'ms');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});