const { runWithSchema, fq, dbQuery } = require('../lib/db');

const keys = process.argv.slice(2).map((s) => s.trim().toUpperCase()).filter(Boolean);

runWithSchema('vietnam', async () => {
  if (!keys.length) {
    console.log('usage: node scripts/check_missing_dim_product.js SPU ...');
    return;
  }
  const r = await dbQuery(
    `
    SELECT k.spu,
      (SELECT count(*)::int FROM ${fq('dim_product')} p WHERE upper(btrim(p.spu)) = k.spu) AS in_product,
      (SELECT count(*)::int FROM ${fq('dim_variant')} v WHERE upper(btrim(v.spu)) = k.spu) AS in_var_spu,
      (SELECT max(v.sku) FROM ${fq('dim_variant')} v WHERE upper(btrim(v.sku)) LIKE k.spu || '%') AS sku_hit,
      (SELECT count(*)::int FROM ${fq('fact_order_line')} ol WHERE upper(btrim(ol.spu)) = k.spu) AS ol_lines
    FROM unnest($1::text[]) AS k(spu)`,
    [keys]
  );
  console.table(r.rows);

  const ol = await dbQuery(
    `
    SELECT upper(btrim(ol.spu)) AS spu, max(ol.sku) AS sku, max(ol.title) AS title, count(*)::int AS n
    FROM ${fq('fact_order_line')} ol
    WHERE upper(btrim(ol.spu)) = ANY($1::text[])
    GROUP BY 1`,
    [keys]
  );
  console.log('order_line', ol.rows);
}).catch((e) => {
  console.error(e);
  process.exit(1);
});