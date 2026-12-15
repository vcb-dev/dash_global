/**
 * DROP bảng dim trống (0 dòng) và không được Dash/PBI dùng.
 * Giữ global.dim_muc_tieu (Power BI / export_sheet).
 * Usage: node scripts/drop_empty_dims.js
 */
const { dbQuery, withDb } = require('../lib/db');

const DROP = [
  { schema: 'vietnam', table: 'dim_promotion', reason: '0 dòng, không join Dash/ETL trong repo' },
  { schema: 'vietnam', table: 'dim_staff', reason: '0 dòng, Dash dùng staff_key trên fact, không join dim' },
  { schema: 'vietnam', table: 'dim_supplier', reason: '0 dòng, không dùng trong repo' },
  { schema: 'vietnam', table: 'dim_muc_tieu', reason: '0 dòng, chỉ placeholder SQL VN (PBI dùng global)' },
];

withDb(async () => {
  for (const { schema, table, reason } of DROP) {
    const fq = `"${schema}"."${table}"`;
    const cnt = await dbQuery(`SELECT count(*)::bigint AS n FROM ${fq}`);
    const n = Number(cnt.rows[0].n);
    if (n > 0) {
      console.log('SKIP', `${schema}.${table}`, `còn ${n} dòng`);
      continue;
    }
    await dbQuery(`DROP TABLE IF EXISTS ${fq} CASCADE`);
    console.log('DROP', `${schema}.${table}`, '—', reason);
  }
  console.log('\nGiữ: global.dim_muc_tieu (PBI, có thể trống).');
});