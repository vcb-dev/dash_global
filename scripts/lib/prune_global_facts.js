/**
 * Giữ đúng 1 batch (max lan_tai trong lich_su_nap) trên mỗi fact — tránh SUM nhầm khi query bảng thô.
 */
const FACTS = [
  'fact_doanh_thu',
  'fact_ton_kho',
  'fact_don_hang',
  'fact_don_hang_ct',
  // fact_po: KHÔNG dọn — giữ lịch sử mọi lần nạp PO (view fact_po_moi_nhat vẫn lấy lần mới nhất)
  // fact_don_kho: đã bỏ
];

async function pruneOldLanTai(client, schema = 'global', opts = {}) {
  const fq = (t) => `"${schema}"."${t}"`;
  const { vacuum = false } = opts;
  const summary = [];
  for (const table of FACTS) {
    const maxR = await client.query(
      `SELECT max(lan_tai) AS mx FROM ${fq('lich_su_nap')} WHERE bang = $1`,
      [table]
    );
    const mx = maxR.rows[0]?.mx;
    if (!mx) {
      summary.push({ table, skipped: true });
      continue;
    }
    const del = await client.query(
      `DELETE FROM ${fq(table)} WHERE lan_tai IS DISTINCT FROM $1::timestamptz`,
      [mx]
    );
    await client.query(
      `DELETE FROM ${fq('lich_su_nap')}
       WHERE bang = $1
         AND lan_tai <> (SELECT max(l.lan_tai) FROM ${fq('lich_su_nap')} l WHERE l.bang = $1)`,
      [table]
    );
    summary.push({ table, keep_lan_tai: mx, deleted: del.rowCount });
    if (vacuum) {
      await client.query(`VACUUM (ANALYZE) ${fq(table)}`);
    }
  }
  if (vacuum) {
    await client.query(`VACUUM (ANALYZE) ${fq('lich_su_nap')}`);
  }
  return summary;
}

module.exports = { pruneOldLanTai, FACTS };