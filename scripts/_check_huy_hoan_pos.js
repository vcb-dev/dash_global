const fs = require('fs');
const path = require('path');
const https = require('https');

function loadEnv(p) {
  const e = { ...process.env };
  if (!fs.existsSync(p)) return e;
  fs.readFileSync(p, 'utf8')
    .split(/\r?\n/)
    .forEach((l) => {
      const m = l.match(/^\s*([^#=]+)=(.*)$/);
      if (m && e[m[1].trim()] === undefined) e[m[1].trim()] = m[2].trim();
    });
  return e;
}

const ENV = {
  ...loadEnv(path.join(__dirname, '..', 'be', '.env')),
  ...loadEnv('D:/Cursor/Global/pancake/.env'),
};

function apiGet(endpoint, params) {
  const q = new URLSearchParams();
  q.set('api_key', ENV.PANCAKE_API_KEY);
  for (const [k, v] of Object.entries(params || {})) {
    if (Array.isArray(v)) v.forEach((x) => q.append(k, String(x)));
    else if (v != null) q.set(k, String(v));
  }
  const url = `https://pos.pages.fm/api/v1/shops/${ENV.PANCAKE_SHOP_ID}/${endpoint}?${q}`;
  return new Promise((resolve, reject) => {
    https
      .get(url, (res) => {
        let b = '';
        res.on('data', (c) => (b += c));
        res.on('end', () => {
          try {
            const j = JSON.parse(b);
            if (res.statusCode >= 400) reject(new Error(`${res.statusCode} ${b.slice(0, 200)}`));
            else resolve(j);
          } catch (e) {
            reject(e);
          }
        });
      })
      .on('error', reject);
  });
}

(async () => {
  const whs = await apiGet('warehouses', {});
  let thId = null;
  let jpId = null;
  for (const w of whs.data || []) {
    const n = String(w.name || '').toUpperCase();
    if (n.includes('THÁI') || n.includes('THAI')) thId = w.id;
    if (n.includes('NHẬT') && n.includes('VAT') && !n.includes('KHÔNG') && !n.includes('KHONG')) jpId = w.id;
  }
  console.log({ thId, jpId });

  async function countStatus(from, to, whId, status) {
    // status: canceled=4? returned=5? Check pancake - typically canceled=4, returned=5, part_returned=6
    // Better: analytics with filter Order.status
    const sale = await apiGet('analytics/sale', {
      since: `${from}T00:00:00`,
      until: `${to}T23:59:59`,
      success_record: 'inserted_at',
      success_status: 0,
      returned_record: 'success_record',
      user_type: 'update',
      filter: JSON.stringify({
        'Order.warehouse_id': [whId],
        'Order.status': [String(status)],
      }),
      'select_fields[]': ['success_order_count', 'total_order_count'],
      'split_by[]': ['Time.day'],
    });
    let orders = 0;
    for (const r of sale.data || []) {
      orders += Number(r.result?.total_order_count ?? r.result?.order_count ?? r.result?.success_order_count) || 0;
    }
    return orders;
  }

  // Pancake status codes commonly: 0 new, 1 confirmed, 2 shipped, 3 delivered, 4 returning?, 5 returned, 6 canceled?
  // From sync script comments and earlier: canceled, returned as names. Probe several.
  const statuses = [4, 5, 6, 7, 15, 16];
  for (const range of [
    ['prior', '2026-10-06', '2026-10-31'],
    ['cur', '2026-11-01', '2026-11-26'],
  ]) {
    const [lab, from, to] = range;
    const row = { lab };
    for (const st of statuses) {
      try {
        row[`TH_st${st}`] = await countStatus(from, to, thId, st);
      } catch (e) {
        row[`TH_st${st}`] = `ERR ${e.message.slice(0, 40)}`;
      }
    }
    console.log(row);
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
