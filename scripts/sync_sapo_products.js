#!/usr/bin/env node
// scripts/sync_sapo_products.js — kéo danh mục sản phẩm/biến thể Sapo → vietnam.dim_product, vietnam.dim_variant.
// Chỉ upsert (thêm + cập nhật), không xóa. Chạy trước sync_sapo_inventory_cost.js để mã mới có SKU + giá vốn.
// Mặc định lấy sản phẩm sửa trong 7 ngày gần nhất; `--full` để kéo toàn bộ.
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

const FULL = process.argv.includes('--full');
const DAYS = Number(process.env.SAPO_PRODUCTS_DAYS || 7);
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

const spuOf = (sku) => {
  const s = String(sku || '').trim().toUpperCase();
  return s ? s.split('-', 1)[0] : null;
};
const num = (v) => {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const ts = (v) => (v ? new Date(v) : null);

const P_COLS = ['product_key', 'spu', 'name', 'product_type', 'vendor', 'tags', 'status', 'published_at', 'created_at', 'updated_at'];
const V_COLS = [
  'variant_key', 'product_key', 'sku', 'spu', 'barcode', 'title', 'option1', 'option2', 'option3',
  'price', 'compare_at_price', 'cost_price', 'weight', 'weight_unit', 'inventory_item_id', 'created_at', 'updated_at',
];

async function upsert(c, table, cols, key, rows) {
  if (!rows.length) return 0;
  let n = 0;
  for (let i = 0; i < rows.length; i += 500) {
    const slice = rows.slice(i, i + 500);
    const vals = [];
    const tuples = slice.map((r, j) => {
      cols.forEach((k) => vals.push(r[k] ?? null));
      const o = j * cols.length;
      return `(${cols.map((_, k) => `$${o + k + 1}`).join(',')}, now())`;
    });
    // cost_price: không ghi đè bằng null (giá vốn chuẩn lấy từ inventory_items ở bước sau).
    const set = cols
      .filter((k) => k !== key)
      .map((k) => (k === 'cost_price' ? `${k} = coalesce(EXCLUDED.${k}, ${table}.${k})` : `${k} = EXCLUDED.${k}`))
      .concat('synced_at = now()')
      .join(', ');
    const r = await c.query(
      `INSERT INTO ${table} (${cols.join(',')}, synced_at) VALUES ${tuples.join(',')}
       ON CONFLICT (${key}) DO UPDATE SET ${set}`,
      vals
    );
    n += r.rowCount || 0;
  }
  return n;
}

(async () => {
  const products = [];
  const variants = [];
  const since = new Date(Date.now() - DAYS * 86400000).toISOString();
  const filter = FULL ? '' : `&modified_on_min=${encodeURIComponent(since)}`;
  for (let page = 1; page <= 400; page++) {
    const data = await sapoGet(`products.json?limit=250&page=${page}${filter}`);
    const batch = data.products || [];
    if (!batch.length) break;
    for (const p of batch) {
      const vs = p.variants || [];
      products.push({
        product_key: p.id,
        spu: spuOf(vs[0]?.sku),
        name: p.name || p.title || null,
        product_type: p.product_type || null,
        vendor: p.vendor || null,
        tags: p.tags || null,
        status: p.status || null,
        published_at: ts(p.published_on || p.published_at),
        created_at: ts(p.created_on || p.created_at),
        updated_at: ts(p.modified_on || p.updated_at),
      });
      for (const v of vs) {
        variants.push({
          variant_key: v.id,
          product_key: p.id,
          sku: v.sku || null,
          spu: spuOf(v.sku),
          barcode: v.barcode || null,
          title: v.title || null,
          option1: v.option1 || null,
          option2: v.option2 || null,
          option3: v.option3 || null,
          price: num(v.price),
          compare_at_price: num(v.compare_at_price),
          cost_price: num(v.cost_price ?? v.cost),
          weight: num(v.weight),
          weight_unit: v.weight_unit || null,
          inventory_item_id: v.inventory_item_id || null,
          created_at: ts(v.created_on || v.created_at),
          updated_at: ts(v.modified_on || v.updated_at),
        });
      }
    }
    if (batch.length < 250) break;
    await new Promise((r) => setTimeout(r, 250));
  }
  console.log(`[sapo] ${FULL ? 'full' : `sửa từ ${since.slice(0, 10)}`}: products=${products.length}, variants=${variants.length}`);

  const c = new Client({ connectionString: DB_URL, ssl: { rejectUnauthorized: false } });
  await c.connect();
  try {
    await c.query('BEGIN');
    await c.query("SET LOCAL statement_timeout = '300000'");
    const np = await upsert(c, 'vietnam.dim_product', P_COLS, 'product_key', products);
    const nv = await upsert(c, 'vietnam.dim_variant', V_COLS, 'variant_key', variants);
    await c.query('COMMIT');
    console.log(`[db] upsert dim_product=${np}, dim_variant=${nv}`);
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    console.error('[db] FAIL:', e.message);
    process.exitCode = 1;
  } finally {
    await c.end();
  }
})();
