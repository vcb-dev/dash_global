/**
 * Liệt kê object schema global + gợi ý bảng không được code tham chiếu.
 * Usage: node scripts/_audit_global_schema.js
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
const ROOT = path.join(__dirname, '..');

function walk(dir, acc = []) {
  if (!fs.existsSync(dir)) return acc;
  for (const name of fs.readdirSync(dir)) {
    if (name === 'node_modules' || name === '.git' || name === 'dist' || name === 'output') continue;
    const p = path.join(dir, name);
    const st = fs.statSync(p);
    if (st.isDirectory()) walk(p, acc);
    else if (/\.(js|jsx|ts|tsx|sql|ps1|md)$/i.test(name)) acc.push(p);
  }
  return acc;
}

(async () => {
  const c = new Client({
    connectionString: ENV.SUPABASE_DB_URL,
    ssl: { rejectUnauthorized: false },
  });
  await c.connect();

  const objs = await c.query(`
    SELECT c.relkind,
           c.relname AS name,
           pg_size_pretty(pg_total_relation_size(c.oid)) AS size,
           pg_total_relation_size(c.oid)::bigint AS bytes,
           CASE c.relkind
             WHEN 'r' THEN 'table'
             WHEN 'v' THEN 'view'
             WHEN 'm' THEN 'matview'
             WHEN 'i' THEN 'index'
             WHEN 'S' THEN 'sequence'
             ELSE c.relkind::text
           END AS kind
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'global'
      AND c.relkind IN ('r','v','m')
    ORDER BY c.relkind, c.relname`);
  console.log('=== objects ===');
  console.table(objs.rows.map((r) => ({ kind: r.kind, name: r.name, size: r.size })));

  const files = walk(ROOT);
  const blob = files.map((f) => fs.readFileSync(f, 'utf8')).join('\n');

  const candidates = objs.rows.filter((r) => r.kind === 'table' || r.kind === 'view' || r.kind === 'matview');
  const unused = [];
  const used = [];
  for (const o of candidates) {
    // match bare name or schema-qualified
    const re = new RegExp(`(?:global\\.|["']global["']\\.|fq\\(['\"]|)${o.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`);
    const hit = re.test(blob) || blob.includes(`'${o.name}'`) || blob.includes(`"${o.name}"`);
    // moi_nhat views often only referenced as name
    const hit2 = blob.includes(o.name);
    if (hit2) used.push(o);
    else unused.push(o);
  }

  console.log('\n=== possibly unused (name not found in repo) ===');
  console.table(unused.map((r) => ({ kind: r.kind, name: r.name, size: r.size })));

  console.log('\n=== used (name found) ===');
  console.table(used.map((r) => ({ kind: r.kind, name: r.name, size: r.size })));

  // row counts for tables
  const tables = objs.rows.filter((r) => r.kind === 'table');
  const counts = [];
  for (const t of tables) {
    try {
      const r = await c.query(`SELECT count(*)::bigint AS n FROM global.${JSON.stringify(t.name).slice(1, -1) ? `"${t.name}"` : t.name}`);
      // safer:
    } catch (_) {
      /* ignore */
    }
    const r = await c.query(`SELECT count(*)::bigint AS n FROM "global"."${t.name}"`);
    counts.push({ name: t.name, rows: r.rows[0].n, size: t.size });
  }
  console.log('\n=== table row counts ===');
  console.table(counts);

  // dead / duplicate lan_tai batches?
  const hasLichSu = tables.some((t) => t.name === 'lich_su_nap');
  if (hasLichSu) {
    const ls = await c.query(`
      SELECT bang, count(*)::int AS batches,
             min(lan_tai)::text AS first_at, max(lan_tai)::text AS last_at,
             sum(so_dong)::bigint AS rows_logged
      FROM global.lich_su_nap
      GROUP BY bang ORDER BY bang`);
    console.log('\n=== lich_su_nap ===');
    console.table(ls.rows);
  }

  await c.end();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
