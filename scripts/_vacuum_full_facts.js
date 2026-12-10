/**
 * VACUUM FULL fact sau prune lan_tai — thu hồi dung lượng ổ.
 * Usage: node scripts/_vacuum_full_facts.js
 */
const fs = require('fs');
const path = require('path');
const { Client } = require(path.join(__dirname, '..', 'be', 'node_modules', 'pg'));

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
const SCHEMA = ENV.DB_SCHEMA || 'global';
const fq = (t) => `"${SCHEMA}"."${t}"`;
const TABLES = [
  'fact_ton_kho',
  'fact_don_hang_ct',
  'fact_don_hang',
  'fact_doanh_thu',
  'fact_po',
  'fact_don_kho',
  'lich_su_nap',
];

(async () => {
  const c = new Client({
    connectionString: ENV.SUPABASE_DB_URL,
    ssl: { rejectUnauthorized: false },
  });
  await c.connect();
  try {
    await c.query('SET statement_timeout = 0');
    for (const t of TABLES) {
      const before = await c.query(
        `SELECT pg_size_pretty(pg_total_relation_size($1::regclass)) AS size`,
        [`${SCHEMA}.${t}`]
      );
      console.log('VACUUM FULL', t, 'before', before.rows[0].size);
      await c.query(`VACUUM (FULL, ANALYZE) ${fq(t)}`);
      const after = await c.query(
        `SELECT pg_size_pretty(pg_total_relation_size($1::regclass)) AS size`,
        [`${SCHEMA}.${t}`]
      );
      console.log('  after', after.rows[0].size);
    }
  } finally {
    await c.end();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
