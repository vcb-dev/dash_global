/**
 * Kiểm tra kẹt pool: query song song + đếm session DB.
 * Usage: node scripts/pool_check.js
 */
const { dbQuery, withDb, runWithSchema, ENV } = require('../lib/db');

const N = Math.max(8, Number(process.env.POOL_CHECK_N || 12));

async function ping() {
  const t0 = Date.now();
  await dbQuery('SELECT 1 AS ok');
  return Date.now() - t0;
}

async function main() {
  console.log('DB_MAX_CONCURRENT (app):', ENV.DB_MAX_CONCURRENT || '(default 5)');
  console.log('Parallel pings:', N);

  const starts = [];
  const proms = [];
  for (let i = 0; i < N; i += 1) {
    starts.push(Date.now());
    proms.push(
      ping().then((ms) => ({ i, ms, wall: Date.now() - starts[i] })),
    );
  }
  const results = await Promise.all(proms);
  const times = results.map((r) => r.ms).sort((a, b) => a - b);
  const walls = results.map((r) => r.wall).sort((a, b) => a - b);
  console.log('query ms  p50:', times[Math.floor(times.length / 2)], 'max:', times[times.length - 1]);
  console.log('wall ms p50:', walls[Math.floor(walls.length / 2)], 'max:', walls[walls.length - 1]);

  await withDb(async () => {
    const act = await dbQuery(`
      SELECT count(*)::int AS total,
             count(*) FILTER (WHERE state = 'active')::int AS active,
             count(*) FILTER (WHERE wait_event_type IS NOT NULL)::int AS waiting
      FROM pg_stat_activity
      WHERE datname = current_database()
        AND pid <> pg_backend_pid()`);
    console.log('pg_stat_activity (other sessions):', act.rows[0]);

    const app = await dbQuery(`
      SELECT application_name, state, count(*)::int AS n
      FROM pg_stat_activity
      WHERE datname = current_database()
      GROUP BY 1, 2 ORDER BY 3 DESC LIMIT 8`);
    console.log('by app/state:', app.rows);
  });

  for (const schema of ['global', 'vietnam']) {
    await runWithSchema(schema, async () => {
      const t0 = Date.now();
      try {
        await dbQuery(
          `SELECT count(*)::int AS n FROM "${schema}"."dim_customer" WHERE false`,
        );
      } catch {
        await dbQuery('SELECT 1');
      }
      const light = Date.now() - t0;
      const t1 = Date.now();
      await dbQuery(
        `SELECT count(*)::bigint AS n FROM "${schema}"."fact_don_hang_moi_nhat" WHERE ngay >= current_date - 7`,
      );
      const heavy = Date.now() - t1;
      console.log(schema, 'light_ms', light, 'fact_don_7d_ms', heavy);
    });
  }
}

main().catch((e) => {
  console.error('pool_check FAIL:', e.message);
  process.exit(1);
});