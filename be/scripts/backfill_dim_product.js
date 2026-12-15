/**
 * Bổ sung vietnam.dim_product cho SPU có bán nhưng không có dòng product (hoặc SPU product lệch variant/fact).
 * Sau đó REFRESH vietnam.mv_dim_spu.
 *
 * Usage:
 *   node scripts/backfill_dim_product.js
 *   node scripts/backfill_dim_product.js D9113 N0082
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

const ENV = loadEnv();
const SCHEMA = 'vietnam';
const fq = (t) => `"${SCHEMA}"."${t}"`;

async function fetchPosProduct(key) {
  if (!ENV.PANCAKE_API_KEY || !ENV.PANCAKE_SHOP_ID) return null;
  const base = `https://pos.pages.fm/api/v1/shops/${ENV.PANCAKE_SHOP_ID}`;
  try {
    const u = new URL(`${base}/products`);
    u.searchParams.set('api_key', ENV.PANCAKE_API_KEY);
    u.searchParams.set('search', key);
    u.searchParams.set('page_size', '20');
    const res = await fetch(u);
    if (!res.ok) return null;
    const j = await res.json();
    const list = j.data || j.products || [];
    for (const p of list) {
      const custom = String(p.custom_id || p.display_id || '')
        .trim()
        .toUpperCase();
      const pid = p.id != null ? BigInt(p.id) : null;
      const name = String(p.name || '').trim();
      const productType = p.product_type || p.type || null;
      const status = p.is_published === false ? 'draft' : 'active';
      const created = p.created_at ? new Date(p.created_at) : null;
      if (custom === key || custom.startsWith(key + '-')) {
        return { product_key: pid, spu: key, name, product_type: productType, status, created_at: created };
      }
      for (const v of p.variations || []) {
        const vc = String(v.custom_id || '')
          .trim()
          .toUpperCase();
        if (vc === key || vc.startsWith(key + '-') || vc.startsWith(key)) {
          return { product_key: pid, spu: key, name: name || String(v.name || '').trim(), product_type: productType, status, created_at: created };
        }
      }
    }
  } catch {
    /* ignore */
  }
  return null;
}

(async () => {
  const argvKeys = process.argv
    .slice(2)
    .map((s) => String(s).trim().toUpperCase())
    .filter(Boolean);

  const client = new Client({
    connectionString: ENV.SUPABASE_DB_URL,
    ssl: { rejectUnauthorized: false },
  });
  await client.connect();
  await client.query("SET statement_timeout = '300000'");

  let keys = argvKeys;
  if (!keys.length) {
    const miss = await client.query(`
      SELECT DISTINCT upper(btrim(f.spu_key)) AS spu_key
      FROM ${fq('fact_doanh_thu_moi_nhat')} f
      WHERE f.spu_key IS NOT NULL AND btrim(f.spu_key) <> ''
        AND NOT EXISTS (
          SELECT 1 FROM ${fq('dim_product')} p WHERE upper(btrim(p.spu)) = upper(btrim(f.spu_key))
        )
      ORDER BY 1`);
    keys = miss.rows.map((r) => r.spu_key);
  }
  console.log('SPU thiếu dim_product:', keys.length);

  const fixed = [];
  for (const key of keys) {
    const bySpu = await client.query(
      `SELECT product_key, spu, name FROM ${fq('dim_product')} WHERE upper(btrim(spu)) = $1`,
      [key]
    );
    if (bySpu.rowCount) {
      fixed.push({ key, action: 'already', ...bySpu.rows[0] });
      continue;
    }

  const fromVar = await client.query(
      `
      SELECT v.product_key, max(p.spu) AS prod_spu, max(p.name) AS prod_name, max(v.spu) AS var_spu,
             max(nullif(btrim(ol.title),'')) AS ol_title
      FROM ${fq('dim_variant')} v
      LEFT JOIN ${fq('dim_product')} p ON p.product_key = v.product_key
      LEFT JOIN ${fq('fact_order_line')} ol ON upper(btrim(ol.spu)) = $1
      WHERE upper(btrim(v.spu)) = $1 OR upper(btrim(v.sku)) LIKE $1 || '%'
      GROUP BY v.product_key`,
      [key]
    );

    if (fromVar.rowCount && fromVar.rows[0].product_key) {
      const row = fromVar.rows[0];
      const pk = row.product_key;
      const name = row.prod_name || row.ol_title || key;
      if (row.prod_spu && upper(row.prod_spu) !== key) {
        await client.query(
          `UPDATE ${fq('dim_product')} p SET spu = $2, name = coalesce(nullif(btrim(p.name),''), $3), synced_at = now()
           WHERE product_key = $1`,
          [pk, key, name]
        );
        fixed.push({ key, action: 'fix_spu', product_key: String(pk), old_spu: row.prod_spu });
      } else if (!row.prod_spu) {
        const ol = await client.query(
          `SELECT max(nullif(btrim(title),'')) AS title FROM ${fq('fact_order_line')} WHERE upper(btrim(spu)) = $1`,
          [key]
        );
        const title = ol.rows[0]?.title || key;
        await client.query(
          `INSERT INTO ${fq('dim_product')} (product_key, spu, name, status, created_at, synced_at)
           VALUES ($1, $2, $3, 'active', now(), now())
           ON CONFLICT (product_key) DO UPDATE SET spu = EXCLUDED.spu, name = EXCLUDED.name, synced_at = now()`,
          [pk, key, title]
        );
        fixed.push({ key, action: 'insert_from_variant', product_key: String(pk) });
      }
      continue;
    }

    const pos = await fetchPosProduct(key);
    const ol = await client.query(
      `SELECT max(nullif(btrim(title),'')) AS title, min(date_key) AS min_d FROM ${fq('fact_order_line')} WHERE upper(btrim(spu)) = $1`,
      [key]
    );
    const title = pos?.name || ol.rows[0]?.title || key;
    let pk = pos?.product_key;
    if (!pk) {
      const next = await client.query(`SELECT coalesce(max(product_key), 0) + 1 AS nk FROM ${fq('dim_product')}`);
      pk = next.rows[0].nk;
    }
    await client.query(
      `INSERT INTO ${fq('dim_product')} (product_key, spu, name, product_type, status, created_at, synced_at)
       VALUES ($1, $2, $3, $4, $5, coalesce($6::timestamptz, now()), now())
       ON CONFLICT (product_key) DO UPDATE SET
         spu = EXCLUDED.spu,
         name = coalesce(nullif(btrim(${fq('dim_product')}.name),''), EXCLUDED.name),
         synced_at = now()`,
      [pk, key, title, pos?.product_type || null, pos?.status || 'active', pos?.created_at]
    );
    fixed.push({ key, action: pos ? 'insert_pos' : 'insert_synthetic', product_key: String(pk), title });
  }

  console.log('actions:', fixed);

  const mv = await client.query(
    `SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
     WHERE n.nspname='vietnam' AND c.relname='mv_dim_spu' AND c.relkind='m'`
  );
  if (mv.rowCount) {
    console.log('REFRESH vietnam.mv_dim_spu …');
    await client.query('REFRESH MATERIALIZED VIEW vietnam.mv_dim_spu');
  } else {
    console.log('REFRESH vietnam.dim_spu …');
    await client.query('REFRESH MATERIALIZED VIEW vietnam.dim_spu');
  }

  const check = await client.query(
    `SELECT d.spu_key, d.ten_san_pham, d.chung_loai, d.phan_khuc
     FROM ${fq('dim_spu')} d WHERE d.spu_key = ANY($1::text[]) ORDER BY 1`,
    [keys]
  );
  console.table(check.rows);

  await client.end();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});

function upper(s) {
  return String(s || '').trim().toUpperCase();
}