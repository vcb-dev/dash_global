/**
 * REFRESH matview VN sau ETL — đủ chuỗi phụ thuộc:
 * fact_ton_hien_tai, fact_kho_ngay → mv_fact_ton_kho → dim_spu (phân khúc theo ngày + SPU mới), mv_fact_don_hang_ct.
 */
async function matviewExists(client, name) {
  const r = await client.query(
    `SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
     WHERE n.nspname='vietnam' AND c.relname=$1 AND c.relkind='m'`,
    [name]
  );
  return r.rowCount > 0;
}

async function refreshVietnamTonStack(client, opts = {}) {
  const { log = console.log } = opts;
  await client.query("SET statement_timeout = '900000'");
  for (const mv of ['fact_ton_hien_tai', 'fact_kho_ngay', 'mv_fact_ton_kho', 'dim_spu', 'mv_dim_spu', 'mv_fact_don_hang_ct']) {
    if (!(await matviewExists(client, mv))) continue;
    const t0 = Date.now();
    await client.query(`REFRESH MATERIALIZED VIEW vietnam.${mv}`);
    log(`REFRESH vietnam.${mv} OK (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
  }
}

module.exports = { refreshVietnamTonStack };
