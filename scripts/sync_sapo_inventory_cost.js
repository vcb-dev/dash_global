#!/usr/bin/env node
// scripts/sync_sapo_inventory_cost.js — kéo cost_price từ Sapo /admin/inventory_items.json
// cập nhật vietnam.dim_variant.cost_price & vietnam.fact_inventory (cost_price, inventory_value).
const fs = require('fs');
const path = require('path');
const { Client } = require(path.join(__dirname, '..', 'be', 'node_modules', 'pg'));

function loadEnvFile(p) {
  const out = {};
  if (!fs.existsSync(p)) return out;
  fs.readFileSync(p, 'utf8').split(/\r?\n/).forEach((l) => {
    const m = l.match(/^\s*([^#=]+)=(.*)$/);
    if (m) out[m[1].trim()] = m[2].trim();
  });
  return out;
}

const beEnv = loadEnvFile(path.join(__dirname, '..', 'be', '.env'));
const vnEnv = loadEnvFile(path.join(__dirname, '..', '..', 'Việt Nam', '.env'));

const DB_URL =
  process.env.SUPABASE_DB_URL ||
  beEnv.SUPABASE_DB_URL ||
  (process.env.SUPABASE_POOL_URL || beEnv.SUPABASE_POOL_URL || '').replace(':6543/', ':5432/');
const STORE = process.env.SAPO_STORE_URL || beEnv.SAPO_STORE_URL || vnEnv.SAPO_STORE_URL;
const API_KEY = process.env.SAPO_API_KEY || beEnv.SAPO_API_KEY || vnEnv.SAPO_API_KEY;
const API_SECRET = process.env.SAPO_API_SECRET || beEnv.SAPO_API_SECRET || vnEnv.SAPO_API_SECRET;

if (!DB_URL || !STORE || !API_KEY || !API_SECRET) {
  console.error('Thiếu SUPABASE_DB_URL hoặc SAPO_STORE_URL/SAPO_API_KEY/SAPO_API_SECRET');
  process.exit(1);
}

const auth = 'Basic ' + Buffer.from(`${API_KEY}:${API_SECRET}`).toString('base64');
const base = STORE.replace(/\/+$/, '') + '/admin';

async function sapoGet(endpoint) {
  for (let attempt = 0; attempt < 5; attempt++) {
    let res;
    try {
      res = await fetch(`${base}/${endpoint}`, { headers: { Authorization: auth } });
    } catch (e) {
      // rớt mạng / connect timeout → chờ rồi thử lại
      if (attempt >= 4) throw e;
      await new Promise((r) => setTimeout(r, 3000 * (attempt + 1)));
      continue;
    }
    if (res.status === 429) {
      const wait = Number(res.headers.get('retry-after') || '2') * 1000;
      await new Promise((r) => setTimeout(r, wait));
      continue;
    }
    if (!res.ok) throw new Error(`HTTP ${res.status} on ${endpoint}`);
    return res.json();
  }
  throw new Error(`Retry exhausted on ${endpoint}`);
}

(async () => {
  const items = [];
  const seen = new Set();
  let page = 1;
  while (page <= 120) {
    const data = await sapoGet(`inventory_items.json?limit=250&page=${page}`);
    const batch = data.inventory_items || [];
    if (!batch.length) break;
    let added = 0;
    for (const it of batch) {
      if (it.id != null && !seen.has(it.id)) {
        seen.add(it.id);
        added++;
        const cost = Number(it.cost_price);
        items.push({
          id: Number(it.id),
          cost_price: Number.isFinite(cost) && cost > 0 ? cost : null,
        });
      }
    }
    if (page % 10 === 0) console.log(`[sapo] page=${page}, fetched ${items.length} inventory_items...`);
    if (batch.length < 250 || added === 0) break;
    page++;
    await new Promise((r) => setTimeout(r, 250));
  }

  const withCost = items.filter((x) => x.cost_price != null);
  console.log(`[sapo] total inventory_items=${items.length}, cost_price>0=${withCost.length}`);

  const c = new Client({ connectionString: DB_URL, ssl: { rejectUnauthorized: false } });
  await c.connect();
  try {
    await c.query('BEGIN');
    await c.query("SET LOCAL statement_timeout = '300000'");

    const CHUNK = 5000;
    let updVar = 0;
    let updInv = 0;
    for (let i = 0; i < withCost.length; i += CHUNK) {
      const slice = withCost.slice(i, i + CHUNK);
      const ids = slice.map((x) => x.id);
      const costs = slice.map((x) => x.cost_price);

      const r1 = await c.query(
        `UPDATE vietnam.dim_variant v
         SET cost_price = d.cost
         FROM unnest($1::bigint[], $2::numeric[]) AS d(id, cost)
         WHERE v.inventory_item_id = d.id`,
        [ids, costs]
      );
      updVar += r1.rowCount || 0;

      const r2 = await c.query(
        `UPDATE vietnam.fact_inventory f
         SET cost_price = d.cost,
             inventory_value = coalesce(f.on_hand, 0) * d.cost
         FROM unnest($1::bigint[], $2::numeric[]) AS d(id, cost)
         WHERE f.inventory_item_id = d.id`,
        [ids, costs]
      );
      updInv += r2.rowCount || 0;
    }

    // Fallback cho các SKU còn thiếu cost_price từ public.inventory_in_out (nếu có)
    const coXnt = (await c.query(`SELECT to_regclass('public.inventory_in_out') IS NOT NULL AS ok`)).rows[0].ok;
    const r3 = !coXnt ? { rowCount: 0 } : await c.query(
      `WITH xnt AS (
         SELECT upper(btrim(sku)) AS sku,
                (sum(closing_value) / nullif(sum(closing_quantity), 0))::numeric AS unit_cost
         FROM public.inventory_in_out
         WHERE coalesce(closing_quantity, 0) > 0 AND coalesce(closing_value, 0) > 0
         GROUP BY 1
       )
       UPDATE vietnam.fact_inventory f
       SET cost_price = x.unit_cost,
           inventory_value = coalesce(f.on_hand, 0) * x.unit_cost
       FROM xnt x
       WHERE upper(btrim(f.sku)) = x.sku
         AND coalesce(f.cost_price, 0) = 0`
    );

    const cov = await c.query(
      `SELECT count(*) FILTER (WHERE on_hand > 0) AS pos_rows,
              count(*) FILTER (WHERE on_hand > 0 AND coalesce(cost_price, 0) > 0) AS pos_with_cost,
              coalesce(sum(on_hand) FILTER (WHERE on_hand > 0), 0)::numeric AS sum_qty,
              coalesce(sum(inventory_value) FILTER (WHERE on_hand > 0), 0)::numeric AS sum_val
       FROM vietnam.fact_inventory`
    );

    await c.query('COMMIT');
    console.log(`[db] updated dim_variant=${updVar}, fact_inventory=${updInv}, fallback_xnt=${r3.rowCount}`);
    console.table(cov.rows);
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    console.error('[db] FAIL:', e.message);
    process.exitCode = 1;
  } finally {
    await c.end();
  }
})();
