const { dbQuery, withDb } = require('../lib/db');

withDb(async () => {
  const r = await dbQuery(`
    SELECT n.nspname AS schema, c.relname AS name, c.relkind
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname IN ('global','vietnam') AND c.relname LIKE 'dim_%'
      AND c.relkind IN ('r','v','m')
    ORDER BY 1,2`);
  for (const row of r.rows) {
    const fq = `"${row.schema}"."${row.name}"`;
    let n = 'ERR';
    try {
      const cnt = await dbQuery(`SELECT count(*)::bigint AS n FROM ${fq}`);
      n = String(cnt.rows[0].n);
    } catch (e) {
      n = `ERR ${e.message}`;
    }
    const kind = { r: 'table', v: 'view', m: 'matview' }[row.relkind] || row.relkind;
    console.log(`${row.schema}.${row.name}\t${kind}\t${n}`);
  }
});