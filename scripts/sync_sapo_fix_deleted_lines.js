#!/usr/bin/env node
// scripts/sync_sapo_fix_deleted_lines.js — kéo lại các đơn có tổng dòng > subtotal_price
// từ Sapo /admin/orders.json?ids=... để xoá các line_items đã bị xoá (deleted=true / current_quantity=0)
// và cập nhật lại line_amount/total_discount/net_amount chuẩn trong vietnam.fact_order_line.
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
  console.error('Thiếu SUPABASE_DB_URL hoặc SAPO_* credentials');
  process.exit(1);
}

const auth = 'Basic ' + Buffer.from(`${API_KEY}:${API_SECRET}`).toString('base64');
const base = STORE.replace(/\/+$/, '') + '/admin';

async function sapoGet(endpoint) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const res = await fetch(`${base}/${endpoint}`, { headers: { Authorization: auth } });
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
  const c = new Client({ connectionString: DB_URL, ssl: { rejectUnauthorized: false } });
  await c.connect();
  try {
    const { rows: todo } = await c.query(`
      SELECT o.order_key::text AS id
      FROM vietnam.fact_order o
      JOIN vietnam.fact_order_line ol ON ol.order_key = o.order_key
      GROUP BY o.order_key, o.subtotal_price, o.total_discounts
      HAVING sum(coalesce(ol.total_discount, 0)) > coalesce(o.subtotal_price, 0) + coalesce(o.total_discounts, 0) + 1
      ORDER BY o.order_key DESC
    `);
    console.log(`[sapo] orders with possible deleted lines: ${todo.length}`);
    if (!todo.length) return;

    const BATCH = 50;
    let deletedLines = 0;
    let processedOrders = 0;

    for (let i = 0; i < todo.length; i += BATCH) {
      const ids = todo.slice(i, i + BATCH).map((r) => r.id);
      const data = await sapoGet(`orders.json?ids=${ids.join(',')}&limit=250`);
      const orders = data.orders || [];

      const delKeys = [];
      const updRows = [];
      for (const o of orders) {
        const orderKey = o.id;
        for (const li of o.line_items || []) {
          const curQty = li.current_quantity;
          if (li.deleted === true || (curQty != null && Number(curQty) <= 0)) {
            delKeys.push(`${orderKey}|${li.id}`);
          } else if (curQty != null && Number(curQty) > 0 && Number(curQty) !== Number(li.quantity)) {
            const q = Number(curQty);
            const p = Number(li.price) || 0;
            const dt = Number(li.discounted_total ?? p * q) || 0;
            updRows.push({ key: `${orderKey}|${li.id}`, qty: q, lineAmt: p * q, dt });
          }
        }
      }

      if (delKeys.length) {
        const res = await c.query(
          `DELETE FROM vietnam.fact_order_line WHERE order_line_key = ANY($1::text[])`,
          [delKeys]
        );
        deletedLines += res.rowCount || 0;
      }
      if (updRows.length) {
        await c.query(
          `UPDATE vietnam.fact_order_line ol
           SET quantity = u.qty, line_amount = u.line_amt, total_discount = u.dt
           FROM unnest($1::text[], $2::numeric[], $3::numeric[], $4::numeric[]) AS u(k, qty, line_amt, dt)
           WHERE ol.order_line_key = u.k`,
          [
            updRows.map((x) => x.key),
            updRows.map((x) => x.qty),
            updRows.map((x) => x.lineAmt),
            updRows.map((x) => x.dt),
          ]
        );
      }

      processedOrders += orders.length;
      if ((i / BATCH + 1) % 10 === 0 || i + BATCH >= todo.length) {
        console.log(`[sapo] processed ${processedOrders}/${todo.length} orders, deleted ${deletedLines} ghost lines`);
      }
      await new Promise((r) => setTimeout(r, 200));
    }

    console.log(`[done] deleted ${deletedLines} deleted/zero-qty lines from vietnam.fact_order_line`);
  } finally {
    await c.end();
  }
})();
