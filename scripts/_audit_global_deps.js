/**
 * Phụ thuộc / index / lan_tai cũ trong schema global.
 * Usage: node scripts/_audit_global_deps.js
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

(async () => {
  const c = new Client({
    connectionString: ENV.SUPABASE_DB_URL,
    ssl: { rejectUnauthorized: false },
  });
  await c.connect();
  try {
    await c.query('SET search_path TO global, public');

    console.log('=== view definitions (candidates) ===');
    const views = await c.query(`
      SELECT c.relname AS name, pg_get_viewdef(c.oid, true) AS def
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'global'
        AND c.relkind = 'v'
        AND c.relname = ANY($1)
      ORDER BY 1
    `, [['fact_don_hang_bi', 'fact_don_hang_ct_bi', 'vw_doanh_thu_tong', 'vw_day_ton_xau', 'vw_day_ton_xau_tong', 'vw_spu_loai_tru_doanh_thu']]);
    for (const r of views.rows) {
      console.log('\n--', r.name);
      console.log(r.def);
    }

    console.log('\n=== dependents of drop candidates ===');
    const deps = await c.query(`
      SELECT
        dependent_ns.nspname || '.' || dependent_view.relname AS dependent,
        source_ns.nspname || '.' || source_table.relname AS source
      FROM pg_depend
      JOIN pg_rewrite ON pg_depend.objid = pg_rewrite.oid
      JOIN pg_class AS dependent_view ON pg_rewrite.ev_class = dependent_view.oid
      JOIN pg_class AS source_table ON pg_depend.refobjid = source_table.oid
      JOIN pg_namespace dependent_ns ON dependent_ns.oid = dependent_view.relnamespace
      JOIN pg_namespace source_ns ON source_ns.oid = source_table.relnamespace
      WHERE source_ns.nspname = 'global'
        AND source_table.relname = ANY($1)
        AND dependent_view.relname <> source_table.relname
      ORDER BY 2, 1
    `, [['dim_sku_attrs', 'ton_xau_chot', 'dim_muc_tieu', 'snapshot_ton_xau', 'spu_loai_tru_doanh_thu']]);
    console.table(deps.rows);

    console.log('\n=== indexes on large facts ===');
    const idx = await c.query(`
      SELECT tablename, indexname,
             pg_size_pretty(pg_relation_size(format('%I.%I', schemaname, indexname))) AS size,
             indexdef
      FROM pg_indexes
      WHERE schemaname = 'global'
        AND tablename IN ('fact_don_hang','fact_don_hang_ct','fact_doanh_thu','fact_ton_kho')
      ORDER BY tablename, indexname
    `);
    console.table(idx.rows.map((r) => ({
      tablename: r.tablename,
      indexname: r.indexname,
      size: r.size,
      indexdef: r.indexdef.slice(0, 120),
    })));

    console.log('\n=== lan_tai counts ===');
    for (const t of ['fact_don_hang', 'fact_don_hang_ct', 'fact_doanh_thu', 'fact_ton_kho', 'fact_po', 'fact_don_kho']) {
      const r = await c.query(`
        SELECT lan_tai, COUNT(*)::int AS n,
               pg_size_pretty(pg_total_relation_size('global.${t}')) AS table_size
        FROM global.${t}
        GROUP BY 1
        ORDER BY 1
      `);
      console.log('\n', t);
      console.table(r.rows);
    }

    console.log('\n=== max lan_tai vs moi_nhat rows ===');
    for (const t of ['fact_don_hang', 'fact_don_hang_ct', 'fact_doanh_thu', 'fact_ton_kho']) {
      const r = await c.query(`
        WITH m AS (SELECT max(lan_tai) AS mx FROM global.${t})
        SELECT
          (SELECT mx FROM m) AS max_lan,
          (SELECT COUNT(*)::int FROM global.${t} f, m WHERE f.lan_tai = m.mx) AS rows_latest,
          (SELECT COUNT(*)::int FROM global.${t} f, m WHERE f.lan_tai < m.mx) AS rows_old
      `);
      console.log(t, r.rows[0]);
    }

    console.log('\n=== ton_xau_chot vs snapshot_ton_xau cols ===');
    const overlap = await c.query(`
      SELECT table_name, column_name, data_type
      FROM information_schema.columns
      WHERE table_schema='global' AND table_name IN ('ton_xau_chot','snapshot_ton_xau','dim_sku_attrs')
      ORDER BY table_name, ordinal_position
    `);
    console.table(overlap.rows);

    console.log('\n=== sample ton_xau_chot / dim_sku_attrs ===');
    console.table((await c.query('SELECT * FROM global.ton_xau_chot LIMIT 3')).rows);
    console.table((await c.query('SELECT * FROM global.dim_sku_attrs LIMIT 3')).rows);

    console.log('\n=== unused indexes? (idx scan = 0) ===');
    const unusedIdx = await c.query(`
      SELECT schemaname, relname AS table, indexrelname AS index,
             idx_scan, pg_size_pretty(pg_relation_size(indexrelid)) AS size
      FROM pg_stat_user_indexes
      WHERE schemaname = 'global' AND idx_scan = 0
        AND indexrelname NOT LIKE '%_pkey'
      ORDER BY pg_relation_size(indexrelid) DESC
    `);
    console.table(unusedIdx.rows);
  } finally {
    await c.end();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
