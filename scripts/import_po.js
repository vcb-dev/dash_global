// Đọc file Excel Danh sách PO → CSV fact_po → nạp Supabase.
// Hàng đang về = so_luong_con_thieu. Join dim_spu qua spu_key (cắt từ SKU / Mã SP gốc).
// Cách dùng: node import_po.js "d:\GLOBAL\Danh_Sach_PO_85_PO_2026-11-18.xlsx"
const fs = require('fs');
const path = require('path');
const XLSX = require('xlsx');

// Usage: node scripts/import_po.js <excel> [--team=all|global|vietnam]
// Team đặt hàng có chữ "global" (không phân biệt hoa thường) → global; còn lại → vietnam.
// Mặc định --team=all: nạp một file Excel vào cả hai schema.
// --ngay=YYYY-MM-DD: ngày snapshot (mặc định lấy từ tên file). --dry: chỉ đọc + in tổng, không ghi gì.
// Đọc được 2 mẫu: «Danh_Sach_PO…» (Team đặt hàng, Số lượng đặt…) và «Chi tiet PO…» (Team order, SL đặt…).
const args = process.argv.slice(2);
const excelPath = args.find((a) => !a.startsWith('--')) ||
  'd:/GLOBAL/Danh_Sach_PO_85_PO_2026-11-18.xlsx';
const teamArg = (args.find((a) => a.startsWith('--team=')) || '--team=all')
  .split('=')[1].toLowerCase();
if (!['global', 'vietnam', 'all'].includes(teamArg)) {
  console.error('--team phải là all, global hoặc vietnam');
  process.exit(2);
}

const DRY = args.includes('--dry');
const ngayArg = (args.find((a) => a.startsWith('--ngay=')) || '').split('=')[1] || null;
if (ngayArg && !/^\d{4}-\d{2}-\d{2}$/.test(ngayArg)) {
  console.error('--ngay phải dạng YYYY-MM-DD');
  process.exit(2);
}

/** Lấy ô theo tên cột đầu tiên có trong dòng (2 mẫu file đặt tên khác nhau). */
function cell(r, ...names) {
  for (const n of names) if (r[n] !== undefined && r[n] !== null) return r[n];
  return null;
}
/** Quy tên của mẫu «Chi tiet PO» về tên cũ — dash lọc theo «Đã đặt hàng» / «Nhận một phần». */
const TRANG_THAI = { 'Đang đặt hàng': 'Đã đặt hàng', 'Nháp': 'Nháp / Chờ duyệt' };
const LOAI_DON = { 'Trong nước': 'Sản xuất VN (SX)', 'Nhập Khẩu': 'Nhập khẩu (NK)' };

function poTeamFromCell(v) {
  const team = String(v || '').replace(/^—$/, '').trim();
  return { team, isGlobal: /global/i.test(team) };
}
const OUT_DIR = path.join(__dirname, '..', 'output');

function getSpuKey(spu, sku) {
  let x = String(spu || '').trim().replace(/,+$/, '').toUpperCase();
  if (!x) x = String(sku || '').trim().replace(/,+$/, '').toUpperCase();
  if (!x) return null;
  if (x.includes('|')) x = x.split('|')[0].trim();
  x = x.replace(/^VN-/, '');
  let prefix = '';
  const tl = x.match(/^TL-\s*(.+)$/);
  if (tl) { prefix = 'TL-'; x = tl[1].trim(); }
  if (x.includes('-')) x = x.split('-')[0].trim();
  return prefix + x || null;
}

function parseDate(v) {
  if (v == null || v === '' || v === '—') return null;
  if (typeof v === 'number') {
    const d = XLSX.SSF.parse_date_code(v); // ô ngày thật của Excel (số serial)
    return d ? `${d.y}-${String(d.m).padStart(2, '0')}-${String(d.d).padStart(2, '0')}` : null;
  }
  const s = String(v).trim();
  let m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  const d = new Date(s);
  if (!Number.isNaN(d.getTime())) return d.toISOString().slice(0, 10);
  return null;
}

function num(v) {
  if (v == null || v === '' || v === '—') return 0;
  const n = Number(String(v).replace(/,/g, '').trim());
  return Number.isFinite(n) ? n : 0;
}

function csvEscape(v) {
  if (v == null) return '';
  const s = String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const snapFromName = path.basename(excelPath).match(/(\d{4}-\d{2}-\d{2})/);
const ngaySnapshot = ngayArg ? ngayArg : snapFromName ? snapFromName[1] : new Date().toISOString().slice(0, 10);

const wb = XLSX.readFile(excelPath);
const sheet = wb.Sheets[wb.SheetNames[0]];
const raw = XLSX.utils.sheet_to_json(sheet, { defval: null, raw: true });
// Thiếu cột team thì mọi PO sẽ rơi hết sang VN → dừng, không nạp.
if (raw.length && !('Team đặt hàng' in raw[0]) && !('Team order' in raw[0])) {
  console.error('File không có cột «Team order» / «Team đặt hàng» nên không chia được Global và VN. Xuất lại file có cột này.');
  process.exit(2);
}

const cols = [
  'ngay', 'ma_po', 'loai_don', 'trang_thai', 'ngay_tao', 'ngay_dat', 'han_giao',
  'nha_cung_cap', 'ma_ncc', 'nguoi_tao', 'nguoi_phu_trach', 'team_dat_hang', 'ghi_chu_po',
  'sku', 'spu_key', 'ten_san_pham', 'ma_sp_goc', 'phan_loai_bien_the',
  'so_luong_dat', 'so_luong_da_nhan', 'so_luong_con_thieu', 'thong_so_ky_thuat',
];

const rowsGlobal = [];
const rowsVietnam = [];
const dimExtra = new Map(); // spu_key → { ten, goc }
for (const r of raw) {
  const { team, isGlobal } = poTeamFromCell(cell(r, 'Team đặt hàng', 'Team order'));
  const sku = String(r['Mã SKU'] || '').trim();
  const goc = String(r['Mã SP gốc'] || '').trim();
  const spuKey = getSpuKey(goc, sku);
  if (!spuKey || !sku) continue;
  const ten = String(r['Tên sản phẩm'] || '').trim();
  const row = {
    ngay: ngaySnapshot,
    ma_po: String(r['Mã PO'] || '').trim(),
    loai_don: ((v) => LOAI_DON[v] || v)(String(cell(r, 'Loại đơn (NK/SX)', 'Loại đơn') || '').trim()),
    trang_thai: ((v) => TRANG_THAI[v] || v)(String(r['Trạng thái'] || '').trim()),
    ngay_tao: parseDate(r['Ngày tạo']),
    ngay_dat: parseDate(r['Ngày đặt hàng']),
    han_giao: parseDate(r['Hạn giao (ETA)']),
    nha_cung_cap: String(r['Nhà cung cấp'] || '').trim(),
    ma_ncc: String(r['Mã NCC'] || '').trim(),
    nguoi_tao: String(r['Người tạo'] || '').trim(),
    nguoi_phu_trach: String(cell(r, 'Người phụ trách', 'Nhân viên phụ trách') || '').trim(),
    team_dat_hang: team,
    ghi_chu_po: String(r['Ghi chú PO'] || '').replace(/^—$/, '').trim(),
    sku,
    spu_key: spuKey,
    ten_san_pham: ten,
    ma_sp_goc: goc,
    phan_loai_bien_the: String(r['Phân loại / Biến thể'] || '').trim(),
    so_luong_dat: num(cell(r, 'Số lượng đặt', 'SL đặt')),
    so_luong_da_nhan: num(cell(r, 'Số lượng đã nhận', 'Thực nhận')),
    so_luong_con_thieu: num(cell(r, 'Số lượng còn thiếu', 'Còn thiếu')),
    thong_so_ky_thuat: String(r['Thông số kỹ thuật'] || '').trim(),
  };
  if (isGlobal) rowsGlobal.push(row);
  else rowsVietnam.push(row);
  if (!dimExtra.has(spuKey)) dimExtra.set(spuKey, { ten, goc });
  else {
    const e = dimExtra.get(spuKey);
    if (!e.ten && ten) e.ten = ten;
    if (goc && !String(e.goc).split('|').includes(goc)) e.goc = [e.goc, goc].filter(Boolean).join('|');
  }
}

if (DRY) {
  for (const [name, rs] of [['global', rowsGlobal], ['vietnam', rowsVietnam]]) {
    const g = {};
    for (const r of rs) {
      const x = (g[r.trang_thai] = g[r.trang_thai] || { po: new Set(), dong: 0, con_thieu: 0 });
      x.po.add(r.ma_po); x.dong++; x.con_thieu += r.so_luong_con_thieu;
    }
    console.log(`[dry] ${name} ngày ${ngaySnapshot}: ${rs.length} dòng`);
    for (const [k, x] of Object.entries(g)) console.log(`   ${k}: ${x.po.size} PO, ${x.dong} dòng, còn thiếu ${x.con_thieu}`);
    if (rs[0]) console.log('   mẫu:', JSON.stringify(rs[rs.length - 1]));
  }
  const all = [...rowsGlobal, ...rowsVietnam];
  const keys = all.map((r) => `${r.ma_po}|${r.sku}`);
  console.log(`[dry] đọc ${raw.length} dòng, nhận ${all.length}, trùng PO+SKU ${keys.length - new Set(keys).size}, không có tên ${all.filter((r) => !r.ten_san_pham).length}`);
  process.exit(0);
}

const rowsForMode =
  teamArg === 'global' ? rowsGlobal : teamArg === 'vietnam' ? rowsVietnam : rowsGlobal;
const boTeam =
  teamArg === 'global'
    ? rowsVietnam.length
    : teamArg === 'vietnam'
      ? rowsGlobal.length
      : 0;

function writePoCsv(fileRows, outFile) {
  const lines = [cols.join(',')];
  for (const row of fileRows) lines.push(cols.map((c) => csvEscape(row[c])).join(','));
  fs.writeFileSync(outFile, '\uFEFF' + lines.join('\n'), 'utf8');
}

fs.mkdirSync(OUT_DIR, { recursive: true });
const tag = ngaySnapshot.replace(/-/g, '');
const outFile = path.join(OUT_DIR, `fact_po_${tag}.csv`);
writePoCsv(rowsForMode, outFile);

const thieu = rowsForMode.reduce((s, r) => s + r.so_luong_con_thieu, 0);
if (teamArg === 'all') {
  const thieuG = rowsGlobal.reduce((s, r) => s + r.so_luong_con_thieu, 0);
  const thieuV = rowsVietnam.reduce((s, r) => s + r.so_luong_con_thieu, 0);
  console.log(
    `fact_po: global ${rowsGlobal.length} | vietnam ${rowsVietnam.length} (Team đặt hàng: *global* → global, còn lại → VN)`
  );
  console.log(`  CSV global → ${outFile} | SL còn thiếu G=${thieuG} V=${thieuV}`);
} else {
  console.log(`fact_po: ${rowsForMode.length} dòng ${teamArg} → ${outFile} (bỏ qua ${boTeam} dòng team khác)`);
  console.log(`  Snapshot ${ngaySnapshot} | SL còn thiếu (hàng đang về): ${thieu}`);
}
console.log(`  SPU unique: ${dimExtra.size}`);

// Bổ sung SPU chưa có trong dim_spu.csv (giữ chung_loai theo chữ cái đầu)
const dimFile = path.join(OUT_DIR, 'dim_spu.csv');
const chung = (k) => {
  const m = { N: 'Nhẫn', B: 'Bông tai', K: 'Kiềng', L: 'Lắc tay', D: 'Dây chuyền', G: 'Đá quý', M: 'Mặt dây', C: 'Charm', V: 'Vòng', O: 'Chốt bông tai' };
  return m[k[0]] || 'Các sản phẩm khác';
};
const loaiMa = (k) => (/^[A-Z]{1,2}\d/.test(k) ? 'Sản phẩm' : 'Khác/Dịch vụ');

if (fs.existsSync(dimFile)) {
  const { parse } = require('csv-parse/sync');
  const dimRows = parse(fs.readFileSync(dimFile, 'utf8').replace(/^\uFEFF/, ''), { columns: true, skip_empty_lines: true });
  const have = new Set(dimRows.map((r) => r.spu_key));
  let added = 0;
  for (const [spuKey, info] of dimExtra) {
    if (have.has(spuKey)) continue;
    const lm = loaiMa(spuKey);
    dimRows.push({
      spu_key: spuKey,
      ten_san_pham: info.ten || '',
      chung_loai: lm === 'Sản phẩm' ? chung(spuKey) : 'Các sản phẩm khác',
      chung_loai_pos: '',
      loai_ma: lm,
      ngay_tao_ma: '',
      ma_cu_moi: 'Mã cũ',
      trong_danh_muc: 'Không',
      spu_goc: info.goc || spuKey,
      phan_khuc: '',
      sl_30_ngay: '',
      ngay_chot_phan_khuc: '',
    });
    have.add(spuKey);
    added++;
  }
  if (added) {
    const dcols = Object.keys(dimRows[0]);
    const dlines = [dcols.join(',')];
    for (const r of dimRows) dlines.push(dcols.map((c) => csvEscape(r[c] ?? '')).join(','));
    fs.writeFileSync(dimFile, '\uFEFF' + dlines.join('\n'), 'utf8');
    console.log(`dim_spu: +${added} SPU từ PO`);
  }
}

// Không kéo dim_date theo ETA PO (tháng 12…). Lịch chỉ theo kỳ doanh thu/tồn (9/2026 → hiện tại).

async function loadVietnamPo(vnRows) {
  if (!vnRows.length) {
    console.log('[vietnam] fact_po: 0 dòng, bỏ qua nạp DB');
    return;
  }
  const be = path.join(__dirname, '..', 'be');
  const env = Object.fromEntries(
    fs.readFileSync(path.join(be, '.env'), 'utf8').split(/\r?\n/)
      .filter((l) => /^\s*[^#=]+=/.test(l))
      .map((l) => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()])
  );
  const URL = process.env.SUPABASE_DB_URL || env.SUPABASE_DB_URL ||
    (env.SUPABASE_POOL_URL || '').replace(':6543/', ':5432/');
  const { Client } = require(path.join(be, 'node_modules', 'pg'));
  const c = new Client({ connectionString: URL, ssl: { rejectUnauthorized: false } });
  await c.connect();
  try {
    await c.query(`CREATE TABLE IF NOT EXISTS vietnam.fact_po (
      lan_tai timestamptz NOT NULL,
      ngay date, ma_po text, loai_don text, trang_thai text,
      ngay_tao date, ngay_dat date, han_giao date,
      nha_cung_cap text, ma_ncc text, nguoi_tao text, nguoi_phu_trach text,
      team_dat_hang text, ghi_chu_po text,
      sku text, spu_key text, ten_san_pham text, ma_sp_goc text, phan_loai_bien_the text,
      so_luong_dat numeric, so_luong_da_nhan numeric, so_luong_con_thieu numeric,
      thong_so_ky_thuat text,
      PRIMARY KEY (lan_tai, ngay, ma_po, sku)
    )`);
    const lanTai = new Date().toISOString();
    await c.query('BEGIN');
    await c.query("SET LOCAL statement_timeout = '120000'");
    const colsIns = ['lan_tai', ...cols];
    for (const row of vnRows) {
      const vals = [lanTai, ...cols.map((k) => (row[k] === '' ? null : row[k]))];
      const ph = vals.map((_, i) => `$${i + 1}`).join(',');
      await c.query(`INSERT INTO vietnam.fact_po (${colsIns.join(',')}) VALUES (${ph})`, vals);
    }
    // View "mới nhất" = chỉ snapshot (lan_tai) vừa chèn
    await c.query(`CREATE OR REPLACE VIEW vietnam.fact_po_moi_nhat AS
      SELECT * FROM vietnam.fact_po WHERE lan_tai = (SELECT max(lan_tai) FROM vietnam.fact_po)`);
    await c.query('COMMIT');
    console.log(`[vietnam] fact_po: nạp ${vnRows.length} dòng @ lan_tai=${lanTai}`);
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    console.error('[vietnam] FAIL:', e.message);
    throw e;
  } finally {
    await c.end();
  }
}

async function loadGlobalPo(poRows) {
  if (!poRows.length) {
    console.log('[global] fact_po: 0 dòng, bỏ qua nạp DB');
    return;
  }
  const be = path.join(__dirname, '..', 'be');
  const env = Object.fromEntries(
    fs.readFileSync(path.join(be, '.env'), 'utf8').split(/\r?\n/)
      .filter((l) => /^\s*[^#=]+=/.test(l))
      .map((l) => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()])
  );
  const URL = process.env.SUPABASE_DB_URL || env.SUPABASE_DB_URL ||
    (env.SUPABASE_POOL_URL || '').replace(':6543/', ':5432/');
  const { Client } = require(path.join(be, 'node_modules', 'pg'));
  const c = new Client({ connectionString: URL, ssl: { rejectUnauthorized: false } });
  await c.connect();
  const lanTai = new Date().toISOString();
  try {
    await c.query('BEGIN');
    await c.query("SET LOCAL statement_timeout = '120000'");
    const colsIns = ['lan_tai', ...cols];
    for (const row of poRows) {
      const vals = [lanTai, ...cols.map((k) => (row[k] === '' ? null : row[k]))];
      const ph = vals.map((_, i) => `$${i + 1}`).join(',');
      await c.query(`INSERT INTO global.fact_po (${colsIns.join(',')}) VALUES (${ph})`, vals);
    }
    const dates = poRows.map((r) => r.ngay).filter(Boolean).sort();
    await c.query(
      `INSERT INTO global.lich_su_nap (lan_tai, bang, tu_ngay, den_ngay, file, so_dong)
       VALUES ($1, 'fact_po', $2, $3, $4, $5)`,
      [lanTai, dates[0], dates[dates.length - 1], path.basename(excelPath), poRows.length]
    );
    await c.query(`CREATE OR REPLACE VIEW global.fact_po_moi_nhat AS
      SELECT f.* FROM global.fact_po f
      WHERE f.lan_tai = (
        SELECT max(l.lan_tai) FROM global.lich_su_nap l WHERE l.bang = 'fact_po'
      )`);
    await c.query('COMMIT');
    console.log(`[global] fact_po: nạp ${poRows.length} dòng @ lan_tai=${lanTai}`);
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    console.error('[global] FAIL:', e.message);
    throw e;
  } finally {
    await c.end();
  }
}

(async () => {
  try {
    if (teamArg === 'global') {
      await loadGlobalPo(rowsGlobal);
      return;
    }
    if (teamArg === 'vietnam') {
      await loadVietnamPo(rowsVietnam);
      return;
    }
    await loadGlobalPo(rowsGlobal);
    await loadVietnamPo(rowsVietnam);
  } catch {
    process.exit(1);
  }
})();
