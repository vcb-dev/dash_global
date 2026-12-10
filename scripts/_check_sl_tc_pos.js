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

function sumSale(data, whFilter) {
  let rev = 0;
  let sl = 0;
  let don = 0;
  for (const r of data || []) {
    const wh = r['Order.warehouse_id'];
    if (whFilter && String(wh) !== String(whFilter)) continue;
    rev += Number(r.result?.revenue) || 0;
    sl += Number(r.result?.product_count) || 0;
    don += Number(r.result?.success_order_count) || 0;
  }
  return { rev: Math.round(rev), sl, don };
}

(async () => {
  const from = '2026-11-01';
  const to = '2026-11-28';
  const since = `${from}T00:00:00`;
  const until = `${to}T23:59:59`;

  const whs = await apiGet('warehouses', {});
  const whMap = {};
  for (const w of whs.data || whs || []) {
    const name = (w.name || w.custom_id || '').toUpperCase();
    whMap[w.id] = name.includes('NHẬT') || name.includes('NHAT') ? 'JP' : name.includes('THÁI') || name.includes('THAI') ? 'TH' : name;
  }
  console.log('warehouses', whMap);
  const jpId = Object.keys(whMap).find((k) => whMap[k] === 'JP');
  const thId = Object.keys(whMap).find((k) => whMap[k] === 'TH');

  const variants = [
    { label: 'chot_inserted', success_record: 'inserted_at', success_status: 0 },
    { label: 'updated_at_ss0', success_record: 'updated_at', success_status: 0 },
    { label: 'updated_at_ss3', success_record: 'updated_at', success_status: 3 },
    { label: 'updated_at_partner', success_record: 'updated_at', success_status: 'send_to_partner' },
  ];

  for (const v of variants) {
    try {
      const sale = await apiGet('analytics/sale', {
        since,
        until,
        success_record: v.success_record,
        success_status: v.success_status,
        returned_record: 'success_record',
        user_type: 'update',
        'select_fields[]': ['success_order_count', 'revenue', 'product_count'],
        'split_by[]': ['Order.warehouse_id'],
      });
      const jp = sumSale(sale.data, jpId);
      const th = sumSale(sale.data, thId);
      console.log(v.label, { JP: jp, TH: th });
    } catch (e) {
      console.log(v.label, 'ERR', e.message);
    }
  }

  // filter status delivered only + inserted_at / updated_at
  for (const sr of ['inserted_at', 'updated_at']) {
    try {
      const sale = await apiGet('analytics/sale', {
        since,
        until,
        success_record: sr,
        success_status: 0,
        returned_record: 'success_record',
        user_type: 'update',
        filter: JSON.stringify({ 'Order.status': ['3'] }),
        'select_fields[]': ['success_order_count', 'revenue', 'product_count'],
        'split_by[]': ['Order.warehouse_id'],
      });
      const jp = sumSale(sale.data, jpId);
      const th = sumSale(sale.data, thId);
      console.log(`filter_status3_${sr}`, { JP: jp, TH: th });
    } catch (e) {
      console.log(`filter_status3_${sr}`, 'ERR', e.message);
    }
  }

  const { Client } = require(path.join(__dirname, '..', 'be', 'node_modules', 'pg'));
  const c = new Client({
    connectionString: ENV.SUPABASE_DB_URL,
    ssl: { rejectUnauthorized: false },
  });
  await c.connect();
  const sl = await c.query(`
    SELECT f.kho,
      coalesce(sum(f.so_luong),0)::float AS sl_all,
      coalesce(sum(f.so_luong) FILTER (
        WHERE coalesce(d.phan_khuc,'') <> 'Dịch vụ/Đặt hàng'
          AND coalesce(d.loai_tru_doanh_thu,false)=false
          AND upper(coalesce(d.spu_key,'')) NOT IN ('C500391')
          AND coalesce(d.ten_san_pham,'') !~* 'b[oộ][[:space:]]*đo[[:space:]]*ni|bo[[:space:]]*do[[:space:]]*ni'
      ),0)::float AS sl_excl_dv,
      coalesce(sum(f.so_luong) FILTER (
        WHERE coalesce(d.phan_khuc,'') = 'Dịch vụ/Đặt hàng'
           OR coalesce(d.loai_tru_doanh_thu,false)=true
           OR upper(coalesce(d.spu_key,'')) IN ('C500391')
           OR coalesce(d.ten_san_pham,'') ~* 'b[oộ][[:space:]]*đo[[:space:]]*ni|bo[[:space:]]*do[[:space:]]*ni'
      ),0)::float AS sl_dv
    FROM global.fact_doanh_thu_moi_nhat f
    LEFT JOIN global.dim_spu d ON d.spu_key = f.spu_key
    WHERE f.ngay BETWEEN $1::date AND $2::date
      AND f.kho IN ('KHO THÁI LAN','KHO NHẬT BẢN')
    GROUP BY f.kho ORDER BY f.kho`, [from, to]);
  console.log('DB SL chot (fact_doanh_thu)', sl.rows);

  const tc = await c.query(`
    SELECT kho,
      round(sum(tong_sau_giam) FILTER (WHERE ngay_thanh_cong BETWEEN $1 AND $2)) AS by_ngay_tc,
      count(*) FILTER (WHERE ngay_thanh_cong BETWEEN $1 AND $2)::int AS don_by_ngay_tc,
      round(sum(tong_sau_giam) FILTER (WHERE ngay BETWEEN $1 AND $2 AND trang_thai_ten='delivered')) AS by_ngay_tao_delivered,
      count(*) FILTER (WHERE ngay BETWEEN $1 AND $2 AND trang_thai_ten='delivered')::int AS don_tao_delivered
    FROM global.fact_don_hang_moi_nhat
    WHERE kho IN ('KHO THÁI LAN','KHO NHẬT BẢN')
    GROUP BY kho ORDER BY kho`, [from, to]);
  console.log('DB TC from orders', tc.rows);

  // Kỳ 1–26 như số POS user đưa trước
  const from26 = '2026-11-01';
  const to26 = '2026-11-26';
  const sale26 = await apiGet('analytics/sale', {
    since: `${from26}T00:00:00`,
    until: `${to26}T23:59:59`,
    success_record: 'inserted_at',
    success_status: 0,
    returned_record: 'success_record',
    user_type: 'update',
    filter: JSON.stringify({ 'Order.status': ['3'] }),
    'select_fields[]': ['success_order_count', 'revenue', 'product_count'],
    'split_by[]': ['Order.warehouse_id'],
  });
  console.log('POS filter delivered+inserted 1-26', {
    JP: sumSale(sale26.data, jpId),
    TH: sumSale(sale26.data, thId),
  });
  // Chỉ kho JP có VAT (sync map) — tránh cộng nhầm kho JP khác
  const whs2 = await apiGet('warehouses', {});
  let jpVatId = null;
  for (const w of whs2.data || whs2 || []) {
    const name = String(w.name || '').toUpperCase();
    if (name.includes('NHẬT') && name.includes('VAT') && !name.includes('KHÔNG') && !name.includes('KHONG')) {
      jpVatId = w.id;
    }
  }
  console.log('JP VAT warehouse id', jpVatId, sumSale(sale26.data, jpVatId));

  const tc26 = await c.query(
    `
    SELECT kho,
      round(sum(tong_sau_giam) FILTER (WHERE ngay_thanh_cong BETWEEN $1 AND $2)) AS by_ngay_tc,
      round(sum(tong_sau_giam) FILTER (WHERE ngay BETWEEN $1 AND $2 AND trang_thai_ten='delivered')) AS by_ngay_tao_delivered
    FROM global.fact_don_hang_moi_nhat
    WHERE kho IN ('KHO THÁI LAN','KHO NHẬT BẢN')
    GROUP BY kho ORDER BY kho`,
    [from26, to26]
  );
  console.log('DB TC 1-26', tc26.rows);

  const sl26 = await c.query(
    `
    SELECT f.kho,
      coalesce(sum(f.so_luong),0)::float AS sl_all,
      coalesce(sum(f.so_luong) FILTER (
        WHERE coalesce(d.phan_khuc,'') <> 'Dịch vụ/Đặt hàng'
          AND coalesce(d.loai_tru_doanh_thu,false)=false
          AND upper(coalesce(d.spu_key,'')) NOT IN ('C500391')
          AND coalesce(d.ten_san_pham,'') !~* 'b[oộ][[:space:]]*đo[[:space:]]*ni|bo[[:space:]]*do[[:space:]]*ni'
      ),0)::float AS sl_excl_dv
    FROM global.fact_doanh_thu_moi_nhat f
    LEFT JOIN global.dim_spu d ON d.spu_key = f.spu_key
    WHERE f.ngay BETWEEN $1::date AND $2::date
      AND f.kho IN ('KHO THÁI LAN','KHO NHẬT BẢN')
    GROUP BY f.kho ORDER BY f.kho`,
    [from26, to26]
  );
  console.log('DB SL chot 1-26', sl26.rows);
  await c.end();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
