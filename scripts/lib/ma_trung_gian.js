/**
 * Mã trung gian (Global / Pancake POS): dựng lại các dòng "Mã trung gian …" LÚC CHỐT ĐƠN
 * từ order.histories, kể cả dòng sau đó đã được đổi sang mã sản phẩm thật.
 *
 * Bảng global.fact_ma_trung_gian — mỗi dòng = 1 dòng mã trung gian có trong đơn lúc tạo:
 *   order_id, item_id, ngay (ngày tạo đơn, giờ VN), kho, trang_thai, so_luong,
 *   gia_tri (VND, SL × giá − giảm dòng, cùng tỷ giá với DT đơn),
 *   da_doi (đã đổi sang mã thật), ngay_doi, doi_sang (tên SP thay thế), doi_sang_sku.
 *
 * Chỉ thêm bảng mới; không đụng fact_don_hang / fact_don_hang_ct.
 */

const isTG = (name) => /^\s*mã\s+trung\s+gian/i.test(String(name || ''));
const isHop = (name) => /^\s*hộp\b/i.test(String(name || ''));

function lineValueNative(it) {
  const qty = Number(it?.quantity) || 0;
  const price = Number(it?.variation_info?.retail_price) || 0;
  const disc = Number(it?.discount_each_product) || 0;
  const giamMoi = it?.is_discount_percent ? (price * disc) / 100 : disc;
  return Math.max(0, qty * (price - giamMoi));
}

function itemKey(x) {
  const id = x?.id ?? x?.new?.id ?? x?.old?.id;
  return id != null ? String(id) : null;
}

/**
 * Trả về các dòng mã trung gian lúc tạo đơn (chưa quy đổi tiền).
 * Duyệt histories từ mới → cũ, hoàn tác từng thay đổi items để ra danh sách dòng ban đầu.
 */
function maTrungGianLines(order) {
  const cur = new Map();
  for (const it of order.items || []) {
    const k = itemKey(it);
    if (k) cur.set(k, it);
  }
  const hist = (order.histories || [])
    .filter((h) => Array.isArray(h.items) && h.items.length)
    .sort((a, b) => String(a.updated_at).localeCompare(String(b.updated_at)));

  // Hoàn tác từ mới → cũ
  const init = new Map(cur);
  for (let i = hist.length - 1; i >= 0; i--) {
    for (const ch of hist[i].items) {
      const k = itemKey(ch);
      if (!k) continue;
      if (ch.new && !ch.old) init.delete(k);
      else if (ch.old) init.set(k, { ...ch.old, id: ch.old.id ?? k });
    }
  }

  const out = [];
  for (const [k, it] of init) {
    if (!isTG(it.variation_info?.name)) continue;
    const now = cur.get(k);
    const stillTG = now && isTG(now.variation_info?.name);
    let ngayDoi = null;
    let doiSang = [];
    if (!stillTG) {
      // Lần sửa đầu tiên bỏ dòng này (xóa, hoặc đổi sang SP khác)
      for (const h of hist) {
        const ch = h.items.find((c) => itemKey(c) === k && c.old && (!c.new || !isTG(c.new.variation_info?.name)));
        if (!ch) continue;
        ngayDoi = h.updated_at || null;
        if (ch.new) doiSang.push(ch.new);
        // SP mới thêm cùng lần sửa (bỏ hộp và mã trung gian)
        for (const c of h.items) {
          if (c.new && !c.old && !isTG(c.new.variation_info?.name) && !isHop(c.new.variation_info?.name)) {
            doiSang.push(c.new);
          }
        }
        break;
      }
    }
    out.push({
      item_id: k,
      so_luong: Number(it.quantity) || 0,
      // Giá gõ tạm lớn hơn tổng đơn hiện tại (nhập nhầm) → chặn ở tổng đơn
      gia_tri_native: stillTG
        ? lineValueNative(it)
        : Math.min(lineValueNative(it), Number(order.total_price_after_sub_discount) || lineValueNative(it)),
      da_doi: stillTG ? 0 : 1,
      ngay_doi: ngayDoi,
      doi_sang: doiSang.map((x) => x.variation_info?.name || '').filter(Boolean).join(' ; ') || null,
      doi_sang_sku:
        doiSang
          .map((x) => String(x.variation_info?.display_id || x.variation_info?.barcode || '').trim())
          .filter(Boolean)
          .join(' ; ') || null,
    });
  }
  // Dòng mã trung gian thêm sau lúc tạo đơn mà đến giờ vẫn chưa đổi: DT chốt đang tính theo mã trung gian → ghi luôn.
  const daGhi = new Set(out.map((x) => x.item_id));
  for (const [k, it] of cur) {
    if (daGhi.has(k) || !isTG(it.variation_info?.name)) continue;
    out.push({
      item_id: k,
      so_luong: Number(it.quantity) || 0,
      gia_tri_native: lineValueNative(it),
      da_doi: 0,
      ngay_doi: null,
      doi_sang: null,
      doi_sang_sku: null,
    });
  }
  return out;
}

const TABLE_DDL = (fq) => `
  CREATE TABLE IF NOT EXISTS ${fq('fact_ma_trung_gian')} (
    order_id text NOT NULL,
    item_id text NOT NULL,
    ngay date,
    kho text,
    trang_thai int,
    so_luong numeric,
    gia_tri numeric,
    da_doi int,
    ngay_doi timestamptz,
    doi_sang text,
    doi_sang_sku text,
    cap_nhat timestamptz DEFAULT now(),
    PRIMARY KEY (order_id, item_id)
  )`;

/** Ghi lại toàn bộ dòng mã trung gian của các đơn vừa kéo (xóa theo order_id rồi chèn). */
async function writeMaTrungGian(client, fq, rows, orderIds) {
  await client.query(TABLE_DDL(fq));
  if (orderIds.length) {
    for (let i = 0; i < orderIds.length; i += 5000) {
      await client.query(`DELETE FROM ${fq('fact_ma_trung_gian')} WHERE order_id = ANY($1::text[])`, [
        orderIds.slice(i, i + 5000),
      ]);
    }
  }
  const cols = ['order_id', 'item_id', 'ngay', 'kho', 'trang_thai', 'so_luong', 'gia_tri', 'da_doi', 'ngay_doi', 'doi_sang', 'doi_sang_sku'];
  for (let i = 0; i < rows.length; i += 500) {
    const chunk = rows.slice(i, i + 500);
    const params = [];
    const values = chunk
      .map((r) => {
        const s = params.length;
        params.push(...cols.map((c) => r[c] ?? null));
        return `(${cols.map((_, j) => `$${s + j + 1}`).join(',')})`;
      })
      .join(',');
    await client.query(
      `INSERT INTO ${fq('fact_ma_trung_gian')} (${cols.join(',')}) VALUES ${values}
       ON CONFLICT (order_id, item_id) DO UPDATE SET ${cols
         .slice(2)
         .map((c) => `${c} = EXCLUDED.${c}`)
         .join(', ')}, cap_nhat = now()`,
      params
    );
  }
  return rows.length;
}

module.exports = { isTG, maTrungGianLines, writeMaTrungGian, TABLE_DDL };
