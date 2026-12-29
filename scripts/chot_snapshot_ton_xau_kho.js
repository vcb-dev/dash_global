// Chốt snapshot Tồn xấu THEO KHO cho 1 ngày (SNAP).
// Khớp định nghĩa "Tồn xấu theo kho" của trang Tồn kho (tonKhoCte): SL bán 1 tháng
// tại đúng kho = 0, loại DV/trung gian/hàng mới, chung_loai hợp lệ, còn tồn.
// Ghi vào global.snapshot_ton_xau (PK ngay_snapshot, spu_key, kho) — view
// vw_day_ton_xau per-kho tự đo "đã đẩy" sau chốt, KHÔNG đụng ở đây.
//
// Dùng:
//   node scripts/chot_snapshot_ton_xau_kho.js            # SNAP = ngày tồn mới nhất
//   node scripts/chot_snapshot_ton_xau_kho.js 2026-12-01 # SNAP chỉ định
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');

const ENV_FILE = path.join(__dirname, '..', 'be', '.env');
const env = Object.fromEntries(
  (fs.existsSync(ENV_FILE) ? fs.readFileSync(ENV_FILE, 'utf8') : '')
    .split(/\r?\n/)
    .filter((l) => /^\s*[^#=]+=/.test(l))
    .map((l) => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()])
);
const SCHEMA = process.env.DB_SCHEMA || env.DB_SCHEMA || 'global';
/** Đồ da: cách tính như Việt Nam (cùng nguồn Sapo), riêng hàng «(THIẾT KẾ)» xét 60 ngày. */
const LA_DO_DA = SCHEMA === 'do_da';
const LA_SAPO = SCHEMA === 'vietnam' || LA_DO_DA;
const q = (id) => `"${id}"`;
const fq = (t) => `${q(SCHEMA)}.${q(t)}`;

/** Số ngày xét bán của phân khúc (VN): 60 ngày nếu tên «(CHẾ TÁC)» ở kho chế tác, còn lại 30 — khớp be/lib/queries.js. */
function laCheTac(ten) {
  if (LA_DO_DA) return `(coalesce(${ten}, '') ~* '\\(\\s*thi[ếe]t\\s*k[ếe]\\s*\\)')`;
  return `(coalesce(${ten}, '') ~* '\\([[:space:]]*ch[ếe]\\s*t[áa]c[[:space:]]*\\)')`;
}
function banNgay(ten, kho) {
  if (LA_DO_DA) return `(CASE WHEN ${laCheTac(ten)} THEN 60 ELSE 30 END)`;
  return `(CASE WHEN ${laCheTac(ten)}
      AND coalesce(${kho}::text, '') ~* 'chế[[:space:]]*tác|che[[:space:]]*tac' THEN 60 ELSE 30 END)`;
}

/** VN: số bán gộp mọi kho theo SPU — mã còn bán ở 1 kho bất kỳ thì không tồn xấu ở kho nào. Global: theo từng kho. */
const GOP_BAN = LA_SAPO;
/** Global: hai kho Nhật (có / không VAT) tính chung số bán — khớp sqlNhomKho ở be/lib/queries.js. */
const nhomKho = (col) =>
  SCHEMA === 'global'
    ? `(CASE WHEN ${col} IN ('KHO NHẬT BẢN', 'KHO NHẬT BẢN KHÔNG VAT') THEN 'KHO NHẬT BẢN (CẢ 2 KHO)' ELSE ${col} END)`
    : col;
const DRY = process.argv.includes('--dry'); // chạy thử: in kết quả rồi ROLLBACK

const argSnap = process.argv[2] && /^\d{4}-\d{2}-\d{2}$/.test(process.argv[2]) ? process.argv[2] : null;

async function ensureTable(c) {
  await c.query(`
    CREATE TABLE IF NOT EXISTS ${fq('snapshot_ton_xau')} (
      ngay_snapshot date NOT NULL,
      spu_key text NOT NULL,
      kho text NOT NULL,
      ten_san_pham text,
      ton_qty numeric,
      ton_value numeric,
      sl_30_tai_chot numeric,
      don_30_tai_chot numeric,
      ngay_nhap_dau date,
      ky_trong_thang text,
      thang date,
      PRIMARY KEY (ngay_snapshot, spu_key, kho)
    )`);
  // Bảng có sẵn (bản cũ) → bổ sung cột thiếu, không phá dữ liệu.
  for (const [col, type] of [
    ['kho', 'text'], ['don_30_tai_chot', 'numeric'], ['ky_trong_thang', 'text'], ['thang', 'date'],
  ]) {
    await c.query(`ALTER TABLE ${fq('snapshot_ton_xau')} ADD COLUMN IF NOT EXISTS ${q(col)} ${type}`);
  }
}

async function main() {
  const client = new Client({ connectionString: process.env.SUPABASE_DB_URL || env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false } });
  await client.connect();
  try {
    await ensureTable(client);

    const ref = await client.query(`SELECT max(ngay)::text AS d FROM ${fq('fact_ton_kho_moi_nhat')}`);
    const snap = argSnap || ref.rows[0].d;
    if (!snap) {
      console.log('Chưa có tồn (fact_ton_kho) → không chốt.');
      return;
    }

    await client.query('BEGIN');
    try {
      // Chốt lại đúng 1 ngày: xóa snapshot cũ của ngày đó (mã rớt khỏi tồn xấu sẽ biến mất), kỳ khác giữ nguyên.
      await client.query(`DELETE FROM ${fq('snapshot_ton_xau')} WHERE ngay_snapshot = $1::date`, [snap]);

      const ins = await client.query(
        `
        WITH ref AS (SELECT $1::date AS snap),
        metric AS (
          SELECT f.spu_key, ${GOP_BAN ? "''::text AS kho" : `${nhomKho('f.kho')} AS kho`},
                 ${
                   LA_SAPO
                     ? `coalesce(
                          nullif(sum(CASE
                            WHEN f.ngay >= (ref.snap - (${banNgay('d.ten_san_pham', 'f.kho')} * INTERVAL '1 day'))::date
                            THEN f.so_luong ELSE 0 END), 0),
                          -- mã «(CHẾ TÁC)» bán từ kho khác vẫn xét đủ 60 ngày
                          sum(CASE WHEN ${laCheTac('d.ten_san_pham')}
                            AND f.ngay >= (ref.snap - INTERVAL '60 days')::date THEN f.so_luong ELSE 0 END),
                          0)::numeric`
                     : 'coalesce(sum(f.so_luong), 0)::numeric'
                 } AS sl_30,
                 coalesce(sum(f.don_chot), 0)::numeric AS don_30
          FROM ${fq('fact_doanh_thu_moi_nhat')} f
          JOIN ${fq('dim_spu')} d ON d.spu_key = f.spu_key
          CROSS JOIN ref
          WHERE f.ngay BETWEEN (ref.snap - INTERVAL '${
            LA_SAPO ? '60 days' : '1 month'
          }')::date AND ref.snap
            ${SCHEMA === 'global' ? "AND f.kho IN ('KHO THÁI LAN', 'KHO NHẬT BẢN', 'KHO NHẬT BẢN KHÔNG VAT', 'KHO MỸ')" : ''}
          GROUP BY f.spu_key${GOP_BAN ? '' : `, ${nhomKho('f.kho')}`}
        ),
        first_import AS (
          SELECT spu_key, kho, min(ngay) FILTER (WHERE coalesce(import_qty, 0) <> 0) AS ngay_nhap_dau
          FROM ${fq('fact_ton_kho_moi_nhat')}
          GROUP BY spu_key, kho
        ),
        base AS (
          SELECT t.spu_key, t.kho, max(d.ten_san_pham) AS ten_san_pham,
                 sum(t.inventory_qty)::numeric AS ton_qty,
                 sum(t.inventory_value)::numeric AS ton_value,
                 coalesce(max(m.sl_30), 0)::numeric AS sl_30,
                 coalesce(max(m.don_30), 0)::numeric AS don_30
          FROM ${fq('fact_ton_kho_moi_nhat')} t
          JOIN ${fq('dim_spu')} d ON d.spu_key = t.spu_key
          LEFT JOIN metric m ON m.spu_key = t.spu_key${GOP_BAN ? '' : ` AND m.kho = ${nhomKho('t.kho')}`}
          CROSS JOIN ref
          WHERE t.ngay = ref.snap
            ${SCHEMA === 'global' ? "AND t.kho IN ('KHO THÁI LAN', 'KHO NHẬT BẢN', 'KHO NHẬT BẢN KHÔNG VAT', 'KHO MỸ')" : `AND NOT EXISTS (SELECT 1 FROM ${fq('kho_loai_tru')} x WHERE x.kho = t.kho)`}
            AND coalesce(t.inventory_qty, 0) > 0
            AND coalesce(d.loai_ma, 'Sản phẩm') = 'Sản phẩm'
            AND coalesce(d.phan_khuc, '') NOT IN ('Mã trung gian', 'Dịch vụ/Đặt hàng', 'Hàng mới', 'Xi')
            AND coalesce(d.loai_tru_doanh_thu, false) = false
            AND (${
              LA_SAPO
                ? `(d.ngay_tao_ma IS NULL OR d.ngay_tao_ma <= (ref.snap - ((CASE WHEN ${laCheTac('d.ten_san_pham')} THEN 60 ELSE 30 END) * INTERVAL '1 day'))::date)`
                : `(d.ngay_tao_ma IS NULL OR d.ngay_tao_ma <= (ref.snap - INTERVAL '30 days')::date)`
            })
            AND coalesce(d.chung_loai, '') <> 'Các sản phẩm khác'
          GROUP BY t.spu_key, t.kho
        )
        INSERT INTO ${fq('snapshot_ton_xau')}
          (ngay_snapshot, spu_key, kho, ten_san_pham, ton_qty, ton_value,
           sl_30_tai_chot, don_30_tai_chot, ngay_nhap_dau, ky_trong_thang, thang)
        SELECT ref.snap, b.spu_key, b.kho, b.ten_san_pham, b.ton_qty, b.ton_value,
               b.sl_30, b.don_30, fi.ngay_nhap_dau,
               ${fq_fn('ten_ky_trong_thang')}(ref.snap),
               date_trunc('month', ref.snap)::date
        FROM base b
        LEFT JOIN first_import fi ON fi.spu_key = b.spu_key AND fi.kho = b.kho
        CROSS JOIN ref
        WHERE b.sl_30 = 0            -- Tồn xấu = không bán trong 30 ngày (VN: ở mọi kho; Global: tại kho đó, hai kho Nhật tính chung)
        ON CONFLICT (ngay_snapshot, spu_key, kho) DO UPDATE SET
          ten_san_pham = EXCLUDED.ten_san_pham,
          ton_qty = EXCLUDED.ton_qty,
          ton_value = EXCLUDED.ton_value,
          sl_30_tai_chot = EXCLUDED.sl_30_tai_chot,
          don_30_tai_chot = EXCLUDED.don_30_tai_chot,
          ngay_nhap_dau = EXCLUDED.ngay_nhap_dau,
          ky_trong_thang = EXCLUDED.ky_trong_thang,
          thang = EXCLUDED.thang
        RETURNING kho, spu_key`,
        [snap]
      );
      await client.query(DRY ? 'ROLLBACK' : 'COMMIT');
      if (DRY) console.log(`[chạy thử, không ghi] ${snap}: ${new Set(ins.rows.map((r) => r.spu_key)).size} mã`);

      const byKho = {};
      for (const r of ins.rows) byKho[r.kho] = (byKho[r.kho] || 0) + 1;
      console.log(`snapshot_ton_xau: chốt ${snap} → ${ins.rowCount} mã tồn xấu (${Object.entries(byKho).map(([k, v]) => `${k}=${v}`).join(', ') || 'trống'})`);
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    }
  } finally {
    await client.end();
  }
}

// Hàm SQL nằm trong schema (ten_ky_trong_thang) — gọi theo schema hiện tại.
function fq_fn(name) {
  return `${q(SCHEMA)}.${q(name)}`;
}

main().catch((e) => { console.error('Lỗi:', e.message); process.exit(1); });
