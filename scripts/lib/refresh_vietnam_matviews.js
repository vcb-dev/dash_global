/**
 * REFRESH matview VN sau ETL (fact_ton_kho đọc qua fact_ton_kho_moi_nhat).
 */
async function refreshVietnamTonStack(client, opts = {}) {
  const { log = console.log } = opts;
  await client.query("SET statement_timeout = '900000'");
  await client.query('REFRESH MATERIALIZED VIEW vietnam.mv_fact_ton_kho');
  log('REFRESH vietnam.mv_fact_ton_kho OK');
  const exists = await client.query(
    `SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
     WHERE n.nspname='vietnam' AND c.relname='mv_dim_spu' AND c.relkind='m'`
  );
  if (exists.rowCount) {
    await client.query('REFRESH MATERIALIZED VIEW vietnam.mv_dim_spu');
    log('REFRESH vietnam.mv_dim_spu OK');
  }
}

module.exports = { refreshVietnamTonStack };