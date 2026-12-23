#!/usr/bin/env node
// Kéo phiếu nhập / chuyển kho / trả NCC / khách trả từ Sapo (chỉ GET) → vietnam.fact_stock_move.
// qty > 0 = vào kho, qty < 0 = ra kho. Bán hàng lấy sẵn từ vietnam.fact_order_line, không kéo ở đây.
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

const env = {
  ...loadEnvFile(path.join(__dirname, '..', '..', 'Việt Nam', '.env')),
  ...loadEnvFile(path.join(__dirname, '..', 'be', '.env')),
  ...process.env,
};
const DB_URL = env.SUPABASE_DB_URL;
if (!DB_URL || !env.SAPO_STORE_URL || !env.SAPO_API_KEY || !env.SAPO_API_SECRET) {
  console.error('Thiếu SUPABASE_DB_URL hoặc SAPO_STORE_URL/SAPO_API_KEY/SAPO_API_SECRET');
  process.exit(1);
}
const auth = 'Basic ' + Buffer.from(`${env.SAPO_API_KEY}:${env.SAPO_API_SECRET}`).toString('base64');
const base = env.SAPO_STORE_URL.replace(/\/+$/, '') + '/admin';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function sapoGet(endpoint) {
  for (let attempt = 0; attempt < 6; attempt++) {
    let res;
    try {
      res = await fetch(`${base}/${endpoint}`, { headers: { Authorization: auth } });
    } catch (e) {
      // rớt mạng / connect timeout → chờ rồi thử lại
      if (attempt >= 4) throw e;
      await sleep(3000 * (attempt + 1));
      continue;
    }
    if (res.status === 429 || res.status >= 500) {
      await sleep(Number(res.headers.get('retry-after') || '3') * 1000);
      continue;
    }
    if (!res.ok) throw new Error(`HTTP ${res.status} on ${endpoint}`);
    return res.json();
  }
  throw new Error(`Retry exhausted on ${endpoint}`);
}

async function fetchAll(resource) {
  const byId = new Map();
  for (let page = 1; page <= 1000; page++) {
    const batch = (await sapoGet(`${resource}.json?limit=250&page=${page}`))[resource] || [];
    const before = byId.size;
    for (const d of batch) byId.set(d.id, d);
    if (batch.length < 250 || byId.size === before) break;
    if (page % 10 === 0) console.log(`[sapo] ${resource}: ${byId.size}...`);
    await sleep(550);
  }
  return [...byId.values()];
}

const vnDate = (iso) =>
  iso ? new Date(new Date(iso).getTime() + 7 * 3600_000).toISOString().slice(0, 10) : null;
const units = (line, field) => Number(line[field] || 0) * (Number(line.ratio) > 0 ? Number(line.ratio) : 1);

const rows = [];
function push(loai, doc, line, ngay, location, qty) {
  if (!ngay || !location || !qty) return;
  rows.push({
    loai, doc_id: doc.id, line_id: line.id, ma_phieu: doc.code || doc.name || null, ngay,
    location_key: location, variant_key: line.variant_id || null,
    sku: String(line.sku || '').trim() || null, qty, status: doc.status || null,
  });
}

const RESOURCES = {
  receive_inventories(d) {
    if (d.cancelled_on) return;
    for (const l of d.line_items || []) {
      push('nhap_ncc', d, l, vnDate(d.received_on), d.location_id, units(l, 'quantity'));
    }
  },
  stock_transfers(d) {
    if (d.cancelled_on) return;
    for (const l of d.line_items || []) {
      push('chuyen_xuat', d, l, vnDate(d.transferred_on), d.origin_location_id, -units(l, 'transferred_quantity'));
      push('chuyen_nhap', d, l, vnDate(d.received_on), d.destination_location_id, units(l, 'accepted_quantity'));
    }
  },
  supplier_returns(d) {
    if (d.cancelled_on) return;
    for (const l of d.line_items || []) {
      push('tra_ncc', d, l, vnDate(d.returned_on), d.location_id, -units(l, 'returned_quantity'));
    }
  },
  order_returns(d) {
    if (d.cancelled_on) return;
    const when = (d.restocked_ons || [])[0] || d.returned_on || d.completed_on || d.modified_on;
    for (const l of d.line_items || []) {
      push('khach_tra', d, l, vnDate(when), d.return_location_id, Number(l.restocked_quantity || 0));
    }
  },
};

(async () => {
  for (const [resource, handle] of Object.entries(RESOURCES)) {
    const docs = await fetchAll(resource);
    const before = rows.length;
    docs.forEach(handle);
    const statuses = {};
    for (const d of docs) statuses[d.status] = (statuses[d.status] || 0) + 1;
    console.log(`[sapo] ${resource}: ${docs.length} phiếu → ${rows.length - before} dòng kho`, statuses);
  }

  const c = new Client({ connectionString: DB_URL, ssl: { rejectUnauthorized: false } });
  await c.connect();
  try {
    await c.query('BEGIN');
    await c.query("SET LOCAL statement_timeout = '600000'");
    await c.query(`CREATE TABLE IF NOT EXISTS vietnam.fact_stock_move (
      loai text NOT NULL, doc_id bigint NOT NULL, line_id bigint NOT NULL, ma_phieu text,
      ngay date NOT NULL, location_key bigint NOT NULL, variant_key bigint, sku text,
      qty numeric NOT NULL, status text, synced_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (loai, doc_id, line_id))`);
    await c.query('CREATE INDEX IF NOT EXISTS idx_vn_fsm_ngay ON vietnam.fact_stock_move (ngay)');
    await c.query('GRANT SELECT ON vietnam.fact_stock_move TO anon, authenticated, service_role');
    // Bảng chỉ do script này ghi: nạp lại toàn bộ trong 1 transaction.
    await c.query('TRUNCATE vietnam.fact_stock_move');
    const cols = ['loai', 'doc_id', 'line_id', 'ma_phieu', 'ngay', 'location_key', 'variant_key', 'sku', 'qty', 'status'];
    for (let i = 0; i < rows.length; i += 2000) {
      await c.query(
        `INSERT INTO vietnam.fact_stock_move (${cols.join(',')})
         SELECT ${cols.join(',')} FROM json_populate_recordset(NULL::vietnam.fact_stock_move, $1::json)
         ON CONFLICT (loai, doc_id, line_id) DO NOTHING`,
        [JSON.stringify(rows.slice(i, i + 2000))]
      );
    }
    await c.query('COMMIT');
    const sum = await c.query(
      `SELECT loai, count(*)::int AS dong, sum(qty)::float AS sl, min(ngay)::text AS tu, max(ngay)::text AS den,
              count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM vietnam.dim_location l WHERE l.location_key = m.location_key))::int AS kho_la
       FROM vietnam.fact_stock_move m GROUP BY loai ORDER BY loai`
    );
    console.table(sum.rows);
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    console.error('[db] FAIL:', e.message);
    process.exitCode = 1;
  } finally {
    await c.end();
  }
})().catch((e) => { console.error(e.message); process.exit(1); });
