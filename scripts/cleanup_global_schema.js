/**
 * Xóa object schema global không dùng + prune lan_tai cũ (giữ batch moi_nhat) + index + vacuum.
 * Usage: node scripts/cleanup_global_schema.js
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

const DROP_VIEWS = ['fact_don_hang_bi', 'fact_don_hang_ct_bi', 'vw_doanh_thu_tong'];
const DROP_TABLES = ['dim_sku_attrs', 'ton_xau_chot'];
const FACTS = [
  'fact_doanh_thu',
  'fact_ton_kho',
  'fact_don_hang',
  'fact_don_hang_ct',
  'fact_po',
  'fact_don_kho',
];

(async () => {
  const c = new Client({
    connectionString: ENV.SUPABASE_DB_URL,
    ssl: { rejectUnauthorized: false },
    statement_timeout: 0,
  });
  await c.connect();
  try {
    await c.query(`SET search_path TO ${SCHEMA}, public`);
    await c.query(`SET statement_timeout = 0`);

    console.log('=== 1) DROP unused views ===');
    for (const v of DROP_VIEWS) {
      await c.query(`DROP VIEW IF EXISTS ${fq(v)}`);
      console.log('dropped view', v);
    }

    console.log('\n=== 2) DROP unused tables ===');
    for (const t of DROP_TABLES) {
      await c.query(`DROP TABLE IF EXISTS ${fq(t)}`);
      console.log('dropped table', t);
    }

    console.log('\n=== 3) Prune old lan_tai (keep max from lich_su_nap) ===');
    for (const t of FACTS) {
      const before = await c.query(`SELECT COUNT(*)::int AS n FROM ${fq(t)}`);
      const maxR = await c.query(
        `SELECT max(lan_tai) AS mx FROM ${fq('lich_su_nap')} WHERE bang = $1`,
        [t]
      );
      const mx = maxR.rows[0]?.mx;
      if (!mx) {
        console.log(t, 'skip — không có lich_su_nap');
        continue;
      }
      const del = await c.query(
        `DELETE FROM ${fq(t)} WHERE lan_tai IS DISTINCT FROM $1::timestamptz`,
        [mx]
      );
      const after = await c.query(`SELECT COUNT(*)::int AS n FROM ${fq(t)}`);
      console.log(t, {
        keep_lan_tai: mx,
        before: before.rows[0].n,
        deleted: del.rowCount,
        after: after.rows[0].n,
      });
    }

    console.log('\n=== 4) Trim lich_su_nap to kept batches ===');
    for (const t of FACTS) {
      const r = await c.query(
        `DELETE FROM ${fq('lich_su_nap')}
         WHERE bang = $1
           AND lan_tai <> (SELECT max(lan_tai) FROM ${fq('lich_su_nap')} l2 WHERE l2.bang = $1)`,
        [t]
      );
      console.log('lich_su_nap', t, 'removed', r.rowCount);
    }

    console.log('\n=== 5) Indexes for hot filters ===');
    const indexes = [
      `CREATE INDEX IF NOT EXISTS fact_doanh_thu_ngay_kho_idx ON ${fq('fact_doanh_thu')} (lan_tai, ngay, kho)`,
      `CREATE INDEX IF NOT EXISTS fact_doanh_thu_spu_idx ON ${fq('fact_doanh_thu')} (lan_tai, spu_key, ngay)`,
      `CREATE INDEX IF NOT EXISTS fact_ton_kho_ngay_kho_idx ON ${fq('fact_ton_kho')} (lan_tai, ngay, kho)`,
      `CREATE INDEX IF NOT EXISTS fact_ton_kho_spu_idx ON ${fq('fact_ton_kho')} (lan_tai, spu_key, ngay)`,
      `CREATE INDEX IF NOT EXISTS fact_don_hang_ngay_kho_idx ON ${fq('fact_don_hang')} (lan_tai, ngay, kho)`,
      `CREATE INDEX IF NOT EXISTS fact_don_hang_status_idx ON ${fq('fact_don_hang')} (lan_tai, trang_thai_ten, ngay)`,
      `CREATE INDEX IF NOT EXISTS fact_don_hang_xuat_idx ON ${fq('fact_don_hang')} (lan_tai, ngay_xuat)`,
      `CREATE INDEX IF NOT EXISTS fact_don_hang_ct_order_idx ON ${fq('fact_don_hang_ct')} (lan_tai, order_id)`,
      `CREATE INDEX IF NOT EXISTS fact_don_hang_ct_spu_idx ON ${fq('fact_don_hang_ct')} (lan_tai, spu_key, ngay)`,
      `CREATE INDEX IF NOT EXISTS fact_don_hang_ct_ngay_kho_idx ON ${fq('fact_don_hang_ct')} (lan_tai, ngay, kho)`,
    ];
    for (const sql of indexes) {
      await c.query(sql);
      console.log('ok', sql.slice(0, 90));
    }

    console.log('\n=== 6) VACUUM FULL ANALYZE (thu hồi dung lượng) ===');
    for (const t of [...FACTS, 'lich_su_nap']) {
      const before = await c.query(
        `SELECT pg_size_pretty(pg_total_relation_size($1::regclass)) AS size`,
        [`${SCHEMA}.${t}`]
      );
      await c.query(`VACUUM (FULL, ANALYZE) ${fq(t)}`);
      const after = await c.query(
        `SELECT pg_size_pretty(pg_total_relation_size($1::regclass)) AS size`,
        [`${SCHEMA}.${t}`]
      );
      console.log('vacuum full', t, before.rows[0].size, '→', after.rows[0].size);
    }
    for (const t of ['dim_spu', 'snapshot_ton_xau']) {
      await c.query(`VACUUM (ANALYZE) ${fq(t)}`);
      console.log('vacuum analyze', t);
    }

    console.log('\n=== 7) sizes after ===');
    const sizes = await c.query(`
      SELECT c.relname AS name, c.relkind,
             pg_size_pretty(pg_total_relation_size(c.oid)) AS size,
             CASE WHEN c.relkind = 'r' THEN (SELECT reltuples::bigint FROM pg_class x WHERE x.oid = c.oid) END AS est_rows
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = $1 AND c.relkind IN ('r','v')
      ORDER BY pg_total_relation_size(c.oid) DESC NULLS LAST, c.relname
    `, [SCHEMA]);
    console.table(sizes.rows);

    console.log('\n=== 8) verify moi_nhat still works ===');
    for (const v of [
      'fact_doanh_thu_moi_nhat',
      'fact_ton_kho_moi_nhat',
      'fact_don_hang_moi_nhat',
      'fact_don_hang_ct_moi_nhat',
      'fact_po_moi_nhat',
      'fact_don_kho_moi_nhat',
    ]) {
      const r = await c.query(`SELECT COUNT(*)::int AS n FROM ${fq(v)}`);
      console.log(v, r.rows[0].n);
    }
  } finally {
    await c.end();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
