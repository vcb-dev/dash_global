import 'dotenv/config';
import express from 'express';
import cors from 'cors';

const PORT = Number(process.env.PORT || 3860);
const BASE = process.env.SMARTBI_BASE;
const KEY = process.env.SMARTBI_KEY;
const TENANT = process.env.SMARTBI_TENANT || 'vienchibao';

if (!KEY) {
  console.error('[fatal] SMARTBI_KEY missing in .env');
  process.exit(1);
}

const app = express();
app.use(cors());
app.use(express.json());

const cache = new Map();
const TTL = 60 * 1000;

async function runSql(sql, max_rows = 20000) {
  const key = sql + '|' + max_rows;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.data;
  const r = await fetch(`${BASE}/tenants/${TENANT}/query`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-API-Key': KEY },
    body: JSON.stringify({ sql, max_rows }),
  });
  if (!r.ok) {
    const txt = await r.text();
    throw new Error(`SmartBI ${r.status}: ${txt.slice(0, 500)}`);
  }
  const j = await r.json();
  cache.set(key, { at: Date.now(), data: j });
  return j;
}

function rangeParams(q) {
  const from = String(q.from || '2026-10-01');
  const to = String(q.to || '2026-10-31');
  // prior same-length period
  const d1 = new Date(from), d2 = new Date(to);
  const days = Math.max(1, Math.round((d2 - d1) / 86400e3) + 1);
  const prevTo = new Date(d1.getTime() - 86400e3).toISOString().slice(0, 10);
  const prevFrom = new Date(d1.getTime() - days * 86400e3).toISOString().slice(0, 10);
  return { from, to, prevFrom, prevTo, days };
}

function esc(s) {
  return String(s ?? '').replace(/'/g, "''");
}

// ---- 1. Overview: KPI + funnel + heatmap ----
app.get('/api/overview', async (req, res) => {
  try {
    const { from, to, prevFrom, prevTo } = rangeParams(req.query);
    const kenh = req.query.kenh && req.query.kenh !== 'All' ? `AND ten_kenh='${esc(req.query.kenh)}'` : '';

    const kpiSql = (f, t) => `
      SELECT
        sum(gmv) AS gmv,
        sum(nmv) AS nmv,
        sum(orders) AS orders,
        sum(orders_success) AS orders_success,
        sum(cancelled_orders) AS cancelled,
        sum(ads_spend) AS ads_spend,
        sum(ads_count) AS ads_count
      FROM mart__sapo_sales_performance
      WHERE date BETWEEN '${f}' AND '${t}' ${kenh}`;

    const heatmapSql = `
      SELECT toDate(date) AS d, sum(gmv) AS gmv
      FROM mart__sapo_sales_performance
      WHERE date BETWEEN '${from}' AND '${to}' ${kenh}
      GROUP BY d ORDER BY d`;

    const kenhSql = `
      SELECT ten_kenh, sum(gmv) AS gmv, sum(orders) AS orders
      FROM mart__sapo_sales_performance
      WHERE date BETWEEN '${from}' AND '${to}'
      GROUP BY ten_kenh ORDER BY gmv DESC`;

    const [cur, prev, heat, kenhList] = await Promise.all([
      runSql(kpiSql(from, to)),
      runSql(kpiSql(prevFrom, prevTo)),
      runSql(heatmapSql),
      runSql(kenhSql),
    ]);

    res.json({
      range: { from, to, prevFrom, prevTo },
      current: cur.rows?.[0] || cur.data?.[0] || {},
      previous: prev.rows?.[0] || prev.data?.[0] || {},
      heatmap: heat.rows || heat.data || [],
      kenh: kenhList.rows || kenhList.data || [],
    });
  } catch (e) {
    console.error('[overview]', e.message);
    res.status(500).json({ error: e.message });
  }
});

// ---- 2. Where: decomp by kenh → product_type → sku ----
app.get('/api/where', async (req, res) => {
  try {
    const { from, to, prevFrom, prevTo } = rangeParams(req.query);
    const sql = (f, t) => `
      SELECT ten_kenh, product_type,
        sum(gmv) AS gmv, sum(orders) AS orders,
        sum(cancelled_orders) AS cancelled
      FROM mart__sapo_sales_performance
      WHERE date BETWEEN '${f}' AND '${t}'
      GROUP BY ten_kenh, product_type ORDER BY gmv DESC`;
    const [cur, prev] = await Promise.all([runSql(sql(from, to)), runSql(sql(prevFrom, prevTo))]);
    res.json({ range: { from, to, prevFrom, prevTo }, current: cur.rows || cur.data || [], previous: prev.rows || prev.data || [] });
  } catch (e) {
    console.error('[where]', e.message);
    res.status(500).json({ error: e.message });
  }
});

// ---- 3. When: heatmap dow × hour (dùng ecom__sapo__order__dim có created_on) ----
app.get('/api/when', async (req, res) => {
  try {
    const { from, to } = rangeParams(req.query);
    const sql = `
      SELECT
        toDate(date) AS d,
        toDayOfWeek(date) AS dow,
        sum(gmv) AS gmv,
        sum(orders) AS orders
      FROM mart__sapo_sales_performance
      WHERE date BETWEEN '${from}' AND '${to}'
      GROUP BY d, dow ORDER BY d`;
    const r = await runSql(sql);
    res.json({ rows: r.rows || r.data || [] });
  } catch (e) {
    console.error('[when]', e.message);
    res.status(500).json({ error: e.message });
  }
});

// ---- 4. Which SPU: top ±Δ gmv, treemap ----
app.get('/api/which', async (req, res) => {
  try {
    const { from, to, prevFrom, prevTo } = rangeParams(req.query);
    const sql = (f, t) => `
      SELECT sku, any(product_name) AS name, any(product_type) AS ptype,
        sum(gmv) AS gmv, sum(orders) AS orders, sum(ads_spend) AS ads
      FROM mart__sapo_sales_performance
      WHERE date BETWEEN '${f}' AND '${t}' AND sku != ''
      GROUP BY sku`;
    const [cur, prev] = await Promise.all([runSql(sql(from, to)), runSql(sql(prevFrom, prevTo))]);
    res.json({ range: { from, to, prevFrom, prevTo }, current: cur.rows || cur.data || [], previous: prev.rows || prev.data || [] });
  } catch (e) {
    console.error('[which]', e.message);
    res.status(500).json({ error: e.message });
  }
});

// ---- 5. Why: 4 signals per SPU ----
app.get('/api/why', async (req, res) => {
  try {
    const { from, to, prevFrom, prevTo } = rangeParams(req.query);
    const sku = req.query.sku ? `AND sku='${esc(req.query.sku)}'` : '';
    const sql = (f, t) => `
      SELECT sku, any(product_name) AS name,
        sum(gmv) AS gmv, sum(orders) AS orders,
        sum(orders_success) AS success, sum(cancelled_orders) AS cancelled,
        sum(ads_spend) AS ads, sum(ads_count) AS ads_cnt,
        avg(inventory_quantity) AS inv_avg,
        uniqExactIf(toDate(date), inventory_quantity=0) AS days_oos,
        uniqExact(toDate(date)) AS days
      FROM mart__sapo_sales_performance
      WHERE date BETWEEN '${f}' AND '${t}' AND sku != '' ${sku}
      GROUP BY sku`;
    const [cur, prev] = await Promise.all([runSql(sql(from, to)), runSql(sql(prevFrom, prevTo))]);
    res.json({ range: { from, to, prevFrom, prevTo }, current: cur.rows || cur.data || [], previous: prev.rows || prev.data || [] });
  } catch (e) {
    console.error('[why]', e.message);
    res.status(500).json({ error: e.message });
  }
});

// ---- 6. Drill-down for 1 SKU ----
app.get('/api/drill', async (req, res) => {
  try {
    const { from, to } = rangeParams(req.query);
    const sku = req.query.sku ? esc(req.query.sku) : '';
    if (!sku) return res.status(400).json({ error: 'sku required' });
    const kpiSql = `
      SELECT sum(gmv) AS gmv, sum(orders) AS orders,
        sum(orders_success) AS success, sum(cancelled_orders) AS cancelled,
        sum(ads_spend) AS ads, avg(roas) AS roas,
        avg(inventory_quantity) AS inv_avg
      FROM mart__sapo_sales_performance
      WHERE date BETWEEN '${from}' AND '${to}' AND sku='${sku}'`;
    const trendSql = `
      SELECT toDate(date) AS d, sum(gmv) AS gmv, sum(ads_spend) AS ads,
        sum(orders) AS orders, avg(inventory_quantity) AS inv
      FROM mart__sapo_sales_performance
      WHERE date BETWEEN '${from}' AND '${to}' AND sku='${sku}'
      GROUP BY d ORDER BY d`;
    const kenhSql = `
      SELECT ten_kenh, sum(gmv) AS gmv, sum(orders) AS orders
      FROM mart__sapo_sales_performance
      WHERE date BETWEEN '${from}' AND '${to}' AND sku='${sku}'
      GROUP BY ten_kenh ORDER BY gmv DESC`;
    const [kpi, trend, kenh] = await Promise.all([runSql(kpiSql), runSql(trendSql), runSql(kenhSql)]);
    res.json({
      sku,
      kpi: kpi.rows?.[0] || kpi.data?.[0] || {},
      trend: trend.rows || trend.data || [],
      kenh: kenh.rows || kenh.data || [],
    });
  } catch (e) {
    console.error('[drill]', e.message);
    res.status(500).json({ error: e.message });
  }
});

// ---- Meta: channels ----
app.get('/api/meta', async (req, res) => {
  try {
    const sql = `SELECT DISTINCT ten_kenh FROM mart__sapo_sales_performance WHERE ten_kenh != '' ORDER BY ten_kenh`;
    const r = await runSql(sql, 100);
    res.json({ kenh: (r.rows || r.data || []).map(x => x.ten_kenh) });
  } catch (e) {
    console.error('[meta]', e.message);
    res.status(500).json({ error: e.message });
  }
});

app.get('/api/health', (_, res) => res.json({ ok: true, tenant: TENANT }));

app.listen(PORT, () => console.log(`[smartbi-be] http://localhost:${PORT} tenant=${TENANT}`));
