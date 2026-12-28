#!/usr/bin/env node
/**
 * Snapshot tồn kho hôm nay: GET /admin/inventory_levels.json theo từng location
 * → vietnam.fact_inventory (on_hand, available, cost, inventory_value).
 * Nên chạy kèm sync_sapo_inventory_cost.js để cost đầy đủ.
 */
const path = require('path');
const { Client } = require(path.join(__dirname, '..', 'be', 'node_modules', 'pg'));
const { loadSapoEnv, sapoGet, spuOf, sleep } = require('./sapo_util');
const { refreshVietnamTonStack } = require('./lib/refresh_vietnam_matviews');

async function fetchLevelsForLocation(base, auth, locationId) {
  const rows = [];
  for (const param of [`location_ids=${locationId}`, `location_id=${locationId}`]) {
    try {
      for (let page = 1; page <= 500; page++) {
        const data = await sapoGet(base, auth, `inventory_levels.json?limit=250&page=${page}&${param}`);
        const batch = data.inventory_levels || [];
        rows.push(...batch);
        if (batch.length < 250) return rows;
        await sleep(450);
      }
      return rows;
    } catch (e) {
      if (param.startsWith('location_id')) throw e;
    }
  }
  return rows;
}

(async () => {
  const { DB_URL, auth, base } = loadSapoEnv();
  const today = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);

  const locData = await sapoGet(base, auth, 'locations.json?limit=250');
  const locs = locData.locations || [];
  console.log(`[sapo] ${locs.length} locations`);

  // Tồn trên Sapo đổi lúc đang lật trang thì 1 dòng có thể về 2 lần → giữ dòng sau cùng.
  const byKey = new Map();
  for (const loc of locs) {
    const lid = loc.id;
    const levels = await fetchLevelsForLocation(base, auth, lid);
    for (const lv of levels) {
      const itemId = lv.inventory_item_id;
      if (itemId == null) continue;
      const onHand = Number(lv.on_hand);
      const cost = Number(lv.cost_price ?? lv.cost);
      const on = Number.isFinite(onHand) ? onHand : null;
      const cp = Number.isFinite(cost) && cost > 0 ? cost : null;
      const key = `${lid}|${itemId}|${today}`;
      byKey.set(key, {
        inventory_key: key,
        snapshot_date: today,
        location_key: lid,
        inventory_item_id: itemId,
        variant_key: lv.variant_id ?? null,
        sku: lv.sku ? String(lv.sku).trim() : null,
        spu: spuOf(lv.sku),
        on_hand: on,
        available: lv.available != null ? Number(lv.available) : null,
        committed: lv.committed != null ? Number(lv.committed) : null,
        incoming: lv.incoming != null ? Number(lv.incoming) : null,
        cost_price: cp,
        inventory_value: on != null && cp != null ? on * cp : null,
      });
    }
    console.log(`  location ${loc.name}: ${levels.length} levels`);
    await sleep(400);
  }

  const invRows = [...byKey.values()];
  console.log(`[sapo] total inventory rows ${invRows.length}`);

  const c = new Client({ connectionString: DB_URL, ssl: { rejectUnauthorized: false } });
  await c.connect();
  try {
    await c.query("SET statement_timeout = '600000'");
    const cols = [
      'inventory_key',
      'snapshot_date',
      'location_key',
      'inventory_item_id',
      'variant_key',
      'sku',
      'spu',
      'on_hand',
      'available',
      'committed',
      'incoming',
      'cost_price',
      'inventory_value',
    ];
    // Ghi trọn gói: lỗi giữa chừng thì không để lại bản chụp thiếu kho.
    await c.query('BEGIN');
    let n = 0;
    for (let i = 0; i < invRows.length; i += 1500) {
      const res = await c.query(
        `INSERT INTO vietnam.fact_inventory (${cols.join(',')}, synced_at)
         SELECT ${cols.join(',')}, now() FROM json_populate_recordset(NULL::vietnam.fact_inventory, $1::json)
         ON CONFLICT (inventory_key) DO UPDATE SET
           on_hand = EXCLUDED.on_hand,
           available = EXCLUDED.available,
           committed = EXCLUDED.committed,
           incoming = EXCLUDED.incoming,
           cost_price = COALESCE(EXCLUDED.cost_price, vietnam.fact_inventory.cost_price),
           inventory_value = COALESCE(EXCLUDED.inventory_value, vietnam.fact_inventory.inventory_value),
           synced_at = now()`,
        [JSON.stringify(invRows.slice(i, i + 1500))]
      );
      n += res.rowCount || 0;
    }
    await c.query('COMMIT');
    const sum = (
      await c.query(
        `SELECT snapshot_date::text, count(*)::int AS dong,
                coalesce(sum(on_hand),0)::float AS sl,
                coalesce(sum(inventory_value),0)::float AS gt
         FROM vietnam.fact_inventory WHERE snapshot_date = $1::date GROUP BY 1`,
        [today]
      )
    ).rows;
    console.log('[db] upserted', n);
    console.table(sum);
    await refreshVietnamTonStack(c, { log: console.log });
  } finally {
    await c.end();
  }
})().catch((e) => {
  console.error(e.message || e);
  process.exit(1);
});