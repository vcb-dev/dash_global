/**
 * Áp function phân khúc chế tác (60n) + rebuild mv_dim_spu trên DB vietnam.
 * Usage: node scripts/patch_phan_khuc_che_tac.js
 */
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');

function loadEnv() {
  const e = { ...process.env };
  const p = path.join(__dirname, '..', '.env');
  if (fs.existsSync(p)) {
    fs.readFileSync(p, 'utf8')
      .split(/\r?\n/)
      .forEach((l) => {
        const m = l.match(/^\s*([^#=]+)=(.*)$/);
        if (m && e[m[1].trim()] === undefined) e[m[1].trim()] = m[2].trim();
      });
  }
  return e;
}

const setupPath = path.join(__dirname, '..', '..', 'scripts', 'vietnam_setup_views.sql');
const setup = fs.readFileSync(setupPath, 'utf8');

function sliceBetween(text, start, end) {
  const i = text.indexOf(start);
  const j = text.indexOf(end, i);
  if (i < 0 || j < 0) throw new Error(`slice ${start}`);
  return text.slice(i, j + end.length);
}

const fnBlock = sliceBetween(
  setup,
  'CREATE OR REPLACE FUNCTION vietnam.spu_la_che_tac',
  'THEN 60 ELSE 30 END;\n$$;'
);

const dimSpuBlock = (() => {
  const i = setup.indexOf('DROP MATERIALIZED VIEW IF EXISTS vietnam.dim_spu CASCADE');
  const j = setup.indexOf('-- 2.7 vw_day_ton_xau', i);
  if (i < 0 || j < 0) throw new Error('dim_spu block');
  return setup.slice(i, j);
})();

(async () => {
  const env = loadEnv();
  const c = new Client({
    connectionString: env.SUPABASE_DB_URL,
    ssl: { rejectUnauthorized: false },
  });
  await c.connect();
  await c.query("SET statement_timeout = '900000'");
  try {
    console.log('Functions spu_la_che_tac / phan_khuc_ban_ngay …');
    await c.query(fnBlock);
    const facade = await c.query(
      `SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
       WHERE n.nspname='vietnam' AND c.relname='mv_dim_spu'`
    );
    if (facade.rowCount) {
      console.log('Rebuild vietnam.mv_dim_spu (facade) …');
      const mvSql = dimSpuBlock.replace(
        'CREATE MATERIALIZED VIEW vietnam.dim_spu AS',
        'CREATE MATERIALIZED VIEW vietnam.mv_dim_spu AS'
      );
      await c.query('DROP MATERIALIZED VIEW IF EXISTS vietnam.mv_dim_spu CASCADE');
      await c.query(mvSql);
      await c.query('CREATE OR REPLACE VIEW vietnam.dim_spu AS SELECT * FROM vietnam.mv_dim_spu');
    } else {
      console.log('Rebuild vietnam.dim_spu …');
      await c.query(dimSpuBlock);
    }
    const r = await c.query(
      `SELECT phan_khuc, count(*)::int n FROM vietnam.dim_spu
       WHERE ten_san_pham ~* '\\(CHẾ TÁC\\)' GROUP BY 1 ORDER BY 1`
    );
    console.table(r.rows);
    console.log('OK');
  } finally {
    await c.end();
  }
})().catch((e) => {
  console.error(e.message || e);
  process.exit(1);
});