/**
 * Thêm SPU có bán trong fact_doanh_thu nhưng thiếu dim_spu, rồi refresh phan_khuc.
 * Usage: node scripts/seed_dim_spu_missing.js
 *        node scripts/seed_dim_spu_missing.js B0084 N9309 D9097
 */
const fs = require('fs');
const path = require('path');
const { Client } = require(path.join(__dirname, '..', 'be', 'node_modules', 'pg'));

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
  // pancake/.env trước (token Pancake), be/.env sau → SUPABASE_DB_URL luôn là DB của be/.env (hvh)
  ...loadEnv(path.join('D:', 'Cursor', 'Global', 'pancake', '.env')),
  ...loadEnv(path.join(__dirname, '..', 'be', '.env')),
};
const SCHEMA = ENV.DB_SCHEMA || 'global';
const fq = (t) => `"${SCHEMA}"."${t}"`;

/** Cửa sổ SL ~30 ngày về trước ngày chốt tồn — không cắt đầu tháng (tránh đầu tháng → gần như toàn Tồn xấu). */
function sqlBanWindow(refAlias = 'ref') {
  return `${refAlias}.ngay_chot - 29`;
}

async function refreshDimSpuPhanKhuc(client) {
  const tu = sqlBanWindow('ref');
  await client.query(`
    WITH ref AS (SELECT max(ngay) AS ngay_chot FROM ${fq('fact_ton_kho_moi_nhat')}),
    ban AS (
      SELECT f.spu_key, coalesce(sum(f.so_luong), 0) AS sl_30n
      FROM ${fq('fact_doanh_thu_moi_nhat')} f, ref
      WHERE f.ngay BETWEEN ${tu} AND ref.ngay_chot
      GROUP BY f.spu_key
    ),
    first_import AS (
      SELECT spu_key, min(ngay) FILTER (WHERE coalesce(import_qty, 0) <> 0) AS ngay_nhap_dau
      FROM ${fq('fact_ton_kho_moi_nhat')}
      GROUP BY spu_key
    ),
    calc AS (
      SELECT d.spu_key, ref.ngay_chot, coalesce(b.sl_30n, 0) AS sl_30n,
        CASE
          WHEN upper(replace(d.spu_key, ' ', '')) LIKE '%MATRUNGGIANBAC%' THEN 'Mã trung gian'
          WHEN d.spu_key = 'DỊCH VỤ XI VÀNG VÀNG TRANG SỨC'
            OR upper(coalesce(d.ten_san_pham,'')) = 'XIVANGVANG'
            THEN 'Xi'
          WHEN d.loai_ma IS DISTINCT FROM 'Sản phẩm' THEN 'Dịch vụ/Đặt hàng'
          WHEN coalesce(b.sl_30n, 0) < 0 THEN 'Khác'
          WHEN coalesce(b.sl_30n, 0) = 0
            AND (
              (fi.ngay_nhap_dau IS NOT NULL AND fi.ngay_nhap_dau >= ${tu})
              OR (d.ngay_tao_ma IS NOT NULL AND d.ngay_tao_ma >= ${tu})
            )
            THEN 'Hàng mới'
          WHEN coalesce(b.sl_30n, 0) = 0 THEN 'Tồn xấu'
          WHEN coalesce(b.sl_30n, 0) < 10 THEN 'Bán chậm'
          WHEN coalesce(b.sl_30n, 0) <= 30 THEN 'Bán thường'
          ELSE 'Bán chạy'
        END AS phan_khuc
      FROM ${fq('dim_spu')} d
      CROSS JOIN ref
      LEFT JOIN ban b ON b.spu_key = d.spu_key
      LEFT JOIN first_import fi ON fi.spu_key = d.spu_key
    )
    UPDATE ${fq('dim_spu')} d SET
      sl_30_ngay = c.sl_30n,
      ngay_chot_phan_khuc = c.ngay_chot,
      phan_khuc = c.phan_khuc
    FROM calc c
    WHERE d.spu_key = c.spu_key`);
}

async function fetchPosNames(keys) {
  const out = {};
  if (!ENV.PANCAKE_API_KEY || !ENV.PANCAKE_SHOP_ID) return out;
  const base = `https://pos.pages.fm/api/v1/shops/${ENV.PANCAKE_SHOP_ID}`;
  for (const key of keys) {
    try {
      const u = new URL(`${base}/products`);
      u.searchParams.set('api_key', ENV.PANCAKE_API_KEY);
      u.searchParams.set('search', key);
      u.searchParams.set('page_size', '20');
      const res = await fetch(u);
      if (!res.ok) continue;
      const j = await res.json();
      const list = j.data || j.products || [];
      for (const p of list) {
        const custom = String(p.custom_id || p.display_id || '')
          .trim()
          .toUpperCase();
        const name = String(p.name || '').trim();
        if (custom === key || custom.startsWith(key + '-')) {
          if (name) out[key] = name;
          break;
        }
        for (const v of p.variations || []) {
          const vc = String(v.custom_id || '')
            .trim()
            .toUpperCase();
          if (vc === key || vc.startsWith(key + '-')) {
            if (name || v.name) out[key] = name || String(v.name).trim();
            break;
          }
        }
        if (out[key]) break;
      }
    } catch {
      /* ignore */
    }
  }
  return out;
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

  let keys = argvKeys;
  if (!keys.length) {
    const miss = await client.query(`
      SELECT DISTINCT upper(btrim(f.spu_key)) AS spu_key
      FROM ${fq('fact_doanh_thu_moi_nhat')} f
      LEFT JOIN ${fq('dim_spu')} d ON d.spu_key = f.spu_key
      WHERE f.kho IN ('KHO NHẬT BẢN','KHO NHẬT BẢN KHÔNG VAT','KHO THÁI LAN')
        AND f.spu_key IS NOT NULL AND btrim(f.spu_key) <> ''
        AND d.spu_key IS NULL
      ORDER BY 1`);
    keys = miss.rows.map((r) => r.spu_key);
  }
  console.log('missing keys', keys);

  if (!keys.length) {
    console.log('không thiếu mã');
    await client.end();
    return;
  }

  // Tên từ fact gần nhất / POS
  const nameFromFact = await client.query(
    `
    SELECT upper(btrim(f.spu_key)) AS spu_key,
           max(nullif(btrim(f.sku),'')) AS sku_sample
    FROM ${fq('fact_doanh_thu_moi_nhat')} f
    WHERE upper(btrim(f.spu_key)) = ANY($1::text[])
    GROUP BY 1`,
    [keys]
  );
  const skuMap = Object.fromEntries(nameFromFact.rows.map((r) => [r.spu_key, r.sku_sample]));
  const posNames = await fetchPosNames(keys);

  // chung_loai mẫu từ mã cùng tiền tố nếu có
  const prefixCl = {};
  for (const k of keys) {
    const pref = k.replace(/\d+$/, '');
    if (!pref || pref === k) continue;
    const hit = await client.query(
      `
      SELECT chung_loai FROM ${fq('dim_spu')}
      WHERE spu_key LIKE $1 AND nullif(btrim(chung_loai),'') IS NOT NULL
      LIMIT 1`,
      [pref + '%']
    );
    if (hit.rows[0]?.chung_loai) prefixCl[k] = hit.rows[0].chung_loai;
  }

  const inserted = [];
  for (const key of keys) {
    const ten = posNames[key] || skuMap[key] || key;
    const chung = prefixCl[key] || 'Các sản phẩm khác';
    const r = await client.query(
      `
      INSERT INTO ${fq('dim_spu')} (spu_key, ten_san_pham, chung_loai, loai_ma, active, spunew)
      VALUES ($1, $2, $3, 'Sản phẩm', true, $1)
      ON CONFLICT (spu_key) DO UPDATE SET
        ten_san_pham = CASE
          WHEN coalesce(nullif(btrim(dim_spu.ten_san_pham),''),'') = '' THEN EXCLUDED.ten_san_pham
          ELSE dim_spu.ten_san_pham END,
        loai_ma = coalesce(dim_spu.loai_ma, EXCLUDED.loai_ma),
        active = true,
        spunew = coalesce(dim_spu.spunew, EXCLUDED.spunew)
      RETURNING spu_key, ten_san_pham, chung_loai, loai_ma`,
      [key, ten, chung]
    );
    inserted.push(r.rows[0]);
  }
  console.log('upserted', inserted);

  await refreshDimSpuPhanKhuc(client);

  const check = await client.query(
    `
    SELECT spu_key, ten_san_pham, phan_khuc, loai_ma, chung_loai, sl_30_ngay
    FROM ${fq('dim_spu')}
    WHERE spu_key = ANY($1::text[])
    ORDER BY spu_key`,
    [keys]
  );
  console.table(check.rows);

  const trong = await client.query(`
    SELECT coalesce(sum(f.order_revenue_vnd),0)::float AS dt,
           coalesce(sum(f.don_chot),0)::float AS don
    FROM ${fq('fact_doanh_thu_moi_nhat')} f
    LEFT JOIN ${fq('dim_spu')} d ON d.spu_key = f.spu_key
    WHERE f.ngay BETWEEN '2026-11-01' AND '2026-11-26'
      AND f.kho IN ('KHO NHẬT BẢN','KHO NHẬT BẢN KHÔNG VAT','KHO THÁI LAN')
      AND (d.spu_key IS NULL OR nullif(btrim(d.phan_khuc),'') IS NULL)`);
  console.log('DT phân khúc (trống) còn lại 1–26/11', trong.rows[0]);

  await client.end();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
