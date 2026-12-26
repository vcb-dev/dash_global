/**
 * Ảnh, loại hàng, số mã con theo SPU (Việt Nam).
 *
 * - Loại hàng và số mã con: vietnam.dim_product / dim_variant.
 * - Ảnh: Sapo products.json (chỉ GET), giữ trong bộ nhớ 24 giờ. Sapo lỗi hoặc chậm → không có ảnh, trang vẫn chạy.
 * - Một SPU có thể gồm nhiều sản phẩm (hàng khách đặt riêng): ưu tiên sản phẩm trùng tên SPU, rồi hàng không phải chế tác.
 */
const { dbQuery } = require('./db');
const { sapoCreds, sapoFetch } = require('./duKienNhap');

const TTL_MS = 24 * 3600 * 1000;
const CHO_TOI_DA_MS = 5000;
const MOI_LUOT = 100;
const UNG_VIEN = 3;
const cache = new Map(); // product_key → { at, src }

const thuNho = (src) => String(src).replace('bizweb.dktcdn.net/', 'bizweb.dktcdn.net/thumb/compact/');

async function napAnh(ids) {
  const c = sapoCreds();
  if (!c || !ids.length) return;
  for (let i = 0; i < ids.length; i += MOI_LUOT) {
    const lo = ids.slice(i, i + MOI_LUOT);
    const res = await sapoFetch(`${c.base}/products.json?ids=${lo.join(',')}&limit=250`, c.auth);
    if (!res.ok) throw new Error(`Sapo products ${res.status}`);
    const co = new Map(((await res.json()).products || []).map((p) => [String(p.id), p.image?.src || p.images?.[0]?.src || null]));
    for (const id of lo) cache.set(id, { at: Date.now(), src: co.get(id) || null });
  }
}

const tenLoai = (t) => {
  const s = String(t || '').split('>>')[0].trim().toLowerCase();
  return s ? s[0].toUpperCase() + s.slice(1) : '';
};

/** Trả { [spu]: { anh, ten, loai, ma_con } }. */
async function thongTinSpu(spus) {
  if (!spus.length) return {};
  const r = await dbQuery(
    `WITH v AS (
       SELECT v.product_key, count(*)::int AS n FROM vietnam.dim_variant v
       JOIN vietnam.dim_product p ON p.product_key = v.product_key
       WHERE p.spu = ANY($1::text[]) GROUP BY 1
     ), x AS (
       SELECT p.spu, p.product_key::text AS id, p.product_type AS loai, d.ten_san_pham AS ten,
              sum(coalesce(v.n,0)) OVER (PARTITION BY p.spu)::int AS ma_con,
              row_number() OVER (PARTITION BY p.spu ORDER BY
                (p.name IS NOT DISTINCT FROM d.ten_san_pham) DESC,
                (p.name ~* 'ch[ếe][[:space:]]*t[áa]c')::int, coalesce(v.n,0) DESC, p.product_key) AS stt
       FROM vietnam.dim_product p
       LEFT JOIN v ON v.product_key = p.product_key
       LEFT JOIN vietnam.dim_spu d ON d.spu_key = p.spu
       WHERE p.spu = ANY($1::text[])
     )
     SELECT * FROM x WHERE stt <= ${UNG_VIEN} ORDER BY spu, stt`,
    [spus]
  );
  const now = Date.now();
  const thieu = r.rows.map((x) => x.id).filter((id) => !(now - (cache.get(id)?.at || 0) < TTL_MS));
  if (thieu.length) {
    let hen;
    await Promise.race([
      napAnh(thieu).catch((e) => console.error('[anh-spu]', e.message || e)),
      new Promise((ok) => {
        hen = setTimeout(ok, CHO_TOI_DA_MS);
      }),
    ]);
    clearTimeout(hen);
  }
  const out = {};
  for (const x of r.rows) {
    const o = out[x.spu] || (out[x.spu] = { anh: null, ten: x.ten || '', loai: tenLoai(x.loai), ma_con: x.ma_con });
    if (!o.loai) o.loai = tenLoai(x.loai);
    const src = cache.get(x.id)?.src;
    if (!o.anh && src) o.anh = thuNho(src);
  }
  return out;
}

module.exports = { thongTinSpu };
