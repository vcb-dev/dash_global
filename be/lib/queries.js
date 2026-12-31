const { fq, withDb, dbQuery, parseRange, SYNC_RANGE_MIN, syncRangeMin, currentSchema, currentProject, ENV, CODE_REV } = require('./db');
const { ghepLyDo } = require('./lyDoHoan');
const { ghepKhachVung } = require('./khachVung');
const { nhomDungNeuSai } = require('./nhomMa');
const { SQL_DT_CHOT_GLOBAL } = require('./dtChot');
const tinhSan = require('./tinhSan');

function sqlTonKhoScope(alias = 't') {
  if (currentSchema() === 'global') {
    return ` AND ${alias}.kho IN ('KHO THÁI LAN', 'KHO NHẬT BẢN', 'KHO NHẬT BẢN KHÔNG VAT', 'KHO MỸ')`;
  }
  return '';
}

const KHO_NHAT_GOP = 'KHO NHẬT BẢN (CẢ 2 KHO)';

/**
 * Nhóm kho để xét bán được / tồn xấu. Global: hai kho Nhật (có VAT, không VAT) tính chung — bán ở kho này thì
 * kho kia cũng coi là bán được, vì hàng nằm kho không VAT nhưng đơn thường ghi ở kho có VAT. Kho khác giữ nguyên.
 */
function sqlNhomKho(col) {
  if (currentSchema() !== 'global') return col;
  return `(CASE WHEN ${col} IN ('KHO NHẬT BẢN', 'KHO NHẬT BẢN KHÔNG VAT') THEN '${KHO_NHAT_GOP}' ELSE ${col} END)`;
}

/** Lọc IN dim_spu cho KPI tồn: Sản phẩm, bỏ TG/DV (Hàng mới vẫn tính tồn nếu còn SL).
 *  Khi chip phân nhóm đang chọn → không auto-loại «Các sản phẩm khác» (tránh xung đột dimWhere). */
/** Cột loại khỏi tồn: VN tách riêng (mã «SL bán âm» bỏ DT nhưng vẫn tính tồn); Global dùng chung cột DT. */
function sqlLoaiTruTonCol(dimAlias = 'd') {
  return currentSchema() === 'vietnam' ? `${dimAlias}.loai_tru_ton` : `${dimAlias}.loai_tru_doanh_thu`;
}

function sqlTonKhoDimIn(dimAlias = 'd', tonAlias = 't', opts = {}) {
  const { excludeHangMoi = false, requireInventoryQty = false, q } = opts;
  const pkList = excludeHangMoi
    ? `('Mã trung gian', 'Dịch vụ/Đặt hàng', 'Hàng mới')`
    : `('Mã trung gian', 'Dịch vụ/Đặt hàng')`;
  let sql = `
    AND coalesce(${dimAlias}.loai_ma, 'Sản phẩm') = 'Sản phẩm'
    AND coalesce(${dimAlias}.phan_khuc, '') NOT IN ${pkList}`;
  const nhomChip = q && q.phan_nhom && q.phan_nhom !== 'All';
  if (!nhomChip) {
    // Mã đầu Q (đồ bạc mẫu, đá rời ở cửa hàng/kho chế tác — không dán lại mã được) vẫn tính tồn.
    sql += `
    AND (coalesce(${dimAlias}.chung_loai, '') <> 'Các sản phẩm khác'
         OR upper(left(btrim(coalesce(${dimAlias}.spu_key, '')), 1)) = 'Q')`;
  }
  sql += `
    AND coalesce(${dimAlias}.loai_ma,'') <> 'Hộp/Phụ kiện'
    AND coalesce(${sqlLoaiTruTonCol(dimAlias)}, false) = false
    AND coalesce(${dimAlias}.ten_san_pham,'') !~* 'kh[ăa]n[[:space:]]*lau|n[ưu][ớo]c[[:space:]]*r[ửu]a'
    AND upper(coalesce(${dimAlias}.spu_key,'')) NOT IN (${SPU_BO_THU_CONG_SQL})
    AND coalesce(${dimAlias}.ten_san_pham,'') !~* 'b[oộ][[:space:]]*đo[[:space:]]*ni|bo[[:space:]]*do[[:space:]]*ni'
    AND upper(left(btrim(${dimAlias}.spu_key), 2)) NOT IN ('HK', 'H0')
    AND coalesce(${dimAlias}.ten_san_pham,'') !~* '^h[ộo]p([[:space:]]|$)'
    ${sqlVnBoSpuNotIn(`${dimAlias}.spu_key`)}`;
  if (requireInventoryQty) {
    sql += ` AND coalesce(${tonAlias}.inventory_qty, 0) <> 0`;
  }
  return sql;
}

/** Chip kho / phân nhóm / mã / SPU trên fact tồn (phan_khuc động xử lý riêng). */
function sqlTonKhoChipWhere(q, params, alias = 't', dimAlias = 'd') {
  let sql = sqlTonKhoScope(alias);
  if (q.kho && q.kho !== 'All') sql += ` AND ${alias}.kho = ${pushKho(params, q.kho)}`;
  sql += dimWhere({ ...q, phan_khuc: 'All' }, params, dimAlias);
  return sql;
}

/** Tuổi SP (ngày) để gán Mã mới theo từng dòng DT — Sapo ~22% ≈ 90; nghiệp vụ VN thường 30. */
function maMoiProductDays() {
  const n = Number(process.env.MA_MOI_NGAY_SAN_PHAM);
  if (Number.isFinite(n) && n > 0 && n <= 365) return Math.floor(n);
  return currentSchema() === 'vietnam' ? 90 : 30;
}

const PHAN_KHUC_BAN_NGAY = 30;
const PHAN_KHUC_BAN_NGAY_CHE_TAC = 60;

/** Đồ da: hàng «(THIẾT KẾ)» xét 60 ngày như hàng chế tác, bán ở kho nào cũng vậy. */
const laDoDa = () => currentProject() === 'do_da';

function sqlSpuLaCheTac(tenExpr) {
  if (laDoDa()) return `(coalesce(${tenExpr}, '') ~* '\\(\\s*thi[ếe]t\\s*k[ếe]\\s*\\)')`;
  return `(coalesce(${tenExpr}, '') ~* '\\([[:space:]]*ch[ếe]\\s*t[áa]c[[:space:]]*\\)')`;
}

function sqlKhoCheTac(khoExpr) {
  return `(coalesce(${khoExpr}::text, '') ~* 'chế[[:space:]]*tác|che[[:space:]]*tac')`;
}

/** 60n khi tên «(CHẾ TÁC)». VN thêm điều kiện kho xưởng chế tác. Global không có kho chế tác nên chỉ xét tên. */
function sqlPhanKhucBanDays(tenExpr, khoExpr = 'NULL') {
  const cheTac =
    currentSchema() === 'vietnam' && !laDoDa()
      ? `${sqlSpuLaCheTac(tenExpr)}
      AND ${khoExpr} IS NOT NULL AND btrim(${khoExpr}::text) <> ''
      AND ${sqlKhoCheTac(khoExpr)}`
      : sqlSpuLaCheTac(tenExpr);
  return `CASE WHEN ${cheTac}
    THEN ${PHAN_KHUC_BAN_NGAY_CHE_TAC} ELSE ${PHAN_KHUC_BAN_NGAY} END`;
}

function sqlMetricBanOuterWhere(ngayExpr, asOfParam) {
  return `${ngayExpr} BETWEEN (${asOfParam}::date - INTERVAL '${PHAN_KHUC_BAN_NGAY_CHE_TAC} days')::date AND ${asOfParam}::date`;
}

function sqlSumSlInPkWindow(qtyExpr, ngayExpr, asOfParam, tenExpr, khoExpr = 'NULL') {
  if (currentSchema() !== 'vietnam') {
    const cheTac = sqlSpuLaCheTac(tenExpr);
    return `coalesce(sum(CASE
      WHEN ${cheTac} AND ${ngayExpr} >= (${asOfParam}::date - INTERVAL '${PHAN_KHUC_BAN_NGAY_CHE_TAC} days')::date THEN ${qtyExpr}
      WHEN NOT (${cheTac}) AND ${ngayExpr} >= (${asOfParam}::date - INTERVAL '1 month')::date THEN ${qtyExpr}
      ELSE 0 END), 0)::float`;
  }
  const days = sqlPhanKhucBanDays(tenExpr, khoExpr);
  // Mã «(CHẾ TÁC)» bán từ kho khác (cửa hàng…) vẫn được xét đủ 60 ngày trước khi coi là không bán.
  // Chỉ dùng khi cửa sổ thường = 0, để hàng tên «(CHẾ TÁC)» bán đại trà không bị cộng dồn 60 ngày.
  return `coalesce(
    nullif(sum(CASE WHEN ${ngayExpr} >= (${asOfParam}::date - (${days}) * INTERVAL '1 day')::date THEN ${qtyExpr} ELSE 0 END), 0),
    sum(CASE WHEN ${sqlSpuLaCheTac(tenExpr)} AND ${ngayExpr} >= (${asOfParam}::date - INTERVAL '${PHAN_KHUC_BAN_NGAY_CHE_TAC} days')::date THEN ${qtyExpr} ELSE 0 END),
    0)::float`;
}

function sqlPkFromSlBan(slExpr, tenExpr, opts = {}) {
  const { asOf = '$1', ngayTao = null, withHangMoi = false, kho = 'NULL' } = opts;
  const days = sqlPhanKhucBanDays(tenExpr, kho);
  let hangMoi = '';
  if (withHangMoi && ngayTao) {
    hangMoi = `WHEN ${ngayTao} IS NOT NULL AND ${ngayTao} >= (${asOf}::date - (${days}) * INTERVAL '1 day')::date THEN 'Hàng mới'\n          `;
  }
  return `CASE
          ${hangMoi}WHEN coalesce(${slExpr}, 0) = 0 THEN 'Tồn xấu'
          WHEN coalesce(${slExpr}, 0) <= 9 THEN 'Bán chậm'
          WHEN coalesce(${slExpr}, 0) <= 29 THEN 'Bán thường'
          ELSE 'Bán chạy'
        END`;
}

/** Tuổi mã tối thiểu để xét tồn xấu: «(CHẾ TÁC)» 60 ngày, còn lại 30 — không phụ thuộc kho. */
function sqlTuoiMaDays(tenExpr) {
  return `CASE WHEN ${sqlSpuLaCheTac(tenExpr)} THEN ${PHAN_KHUC_BAN_NGAY_CHE_TAC} ELSE ${PHAN_KHUC_BAN_NGAY} END`;
}

/** VN: chưa bán + mã tạo chưa đủ tuổi tại ngày chốt = «Hàng mới» (khớp dim_spu), chưa phải tồn xấu. */
function sqlLaHangMoi(slExpr, ngayTaoExpr, asOfParam, tenExpr) {
  if (currentSchema() !== 'vietnam') return 'false';
  return `(coalesce(${slExpr}, 0) = 0 AND ${ngayTaoExpr} IS NOT NULL
    AND ${ngayTaoExpr} > (${asOfParam}::date - (${sqlTuoiMaDays(tenExpr)}) * INTERVAL '1 day')::date)`;
}

/**
 * Global: hàng «(CHẾ TÁC)» chỉ xét tồn xấu khi đã nằm kho đủ 60 ngày (khách đặt mới làm, nên không tính theo ngày đặt).
 * Ngày về kho = ngày gần nhất có nhập làm tồn tăng; khách hủy/hoàn, hàng quay lại kho thì đếm lại từ hôm đó.
 * Trả bảng (spu_key, kho, ngay_ve, ngay_co_hang) chỉ gồm mã mới về CHƯA đủ 60 ngày. Hai kho Nhật tính chung nên chuyển qua lại không tính là về mới.
 * `ngay_co_hang` (mọi loại hàng, cả ba thị trường): ngày gần nhất kho có hàng lại sau khi hết quá VANG_HANG_TOI_DA ngày.
 * Hết ngắn hơn thường là hàng đang chuyển kho hoặc hụt số một ngày, không tính là về mới. Ngày tồn liền trước cách quá xa thì
 * không biết hàng về hôm nào nên cũng không tính.
 */
const VANG_HANG_TOI_DA = 3;
function sqlVeKhoChuaDu60(asOfParam, gopMoiKho = false) {
  const m = `${asOfParam}::date`;
  const kho = gopMoiKho ? "''::text" : sqlNhomKho('t9.kho');
  // Tính một lần (MATERIALIZED): để trần thì database có lúc tính lại cả bảng cho từng mã. VN chỉ cần ngày có hàng nên bỏ dòng tồn 0.
  return `${tinhSan.TU}(
        WITH v9 AS MATERIALIZED (
        SELECT x9.spu_key, x9.kho,
               max(x9.ngay) FILTER (WHERE x9.nhap > 0 AND x9.ton > coalesce(x9.ton_truoc, 0)) AS ngay_ve,
               max(x9.ngay) FILTER (WHERE x9.ton > 0 AND x9.ngay - k9.ngay_truoc <= ${VANG_HANG_TOI_DA + 1}
                 AND (x9.con_hang_truoc IS NULL OR x9.ngay - x9.con_hang_truoc > ${VANG_HANG_TOI_DA + 1})) AS ngay_co_hang
        FROM (
          SELECT t9.spu_key, ${kho} AS kho, t9.ngay,
                 sum(t9.inventory_qty) AS ton, sum(coalesce(t9.import_qty, 0)) AS nhap,
                 lag(sum(t9.inventory_qty)) OVER (PARTITION BY t9.spu_key, ${kho} ORDER BY t9.ngay) AS ton_truoc,
                 max(CASE WHEN sum(t9.inventory_qty) > 0 THEN t9.ngay END) OVER (PARTITION BY t9.spu_key, ${kho} ORDER BY t9.ngay
                   ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS con_hang_truoc
          FROM ${fq('fact_ton_kho_moi_nhat')} t9
          WHERE t9.ngay BETWEEN ${m} - ${PHAN_KHUC_BAN_NGAY_CHE_TAC + VANG_HANG_TOI_DA + 1} AND ${m}${currentSchema() === 'vietnam' ? ' AND t9.inventory_qty <> 0' : ''}
          GROUP BY 1, 2, 3
        ) x9
        JOIN (
          SELECT n9.ngay, lag(n9.ngay) OVER (ORDER BY n9.ngay) AS ngay_truoc
          FROM (SELECT DISTINCT ngay FROM ${fq('fact_ton_kho_moi_nhat')} WHERE ngay BETWEEN ${m} - ${PHAN_KHUC_BAN_NGAY_CHE_TAC + VANG_HANG_TOI_DA + 1} AND ${m}) n9
        ) k9 ON k9.ngay = x9.ngay
        WHERE x9.ngay > ${m} - ${PHAN_KHUC_BAN_NGAY_CHE_TAC}
        GROUP BY 1, 2
        ) SELECT * FROM v9
      )${tinhSan.DEN}`;
}

/** Hàng vào kho chưa đủ 30 ngày («(CHẾ TÁC)» 60) mà chưa bán: đếm từ ngày vào kho, chưa phải tồn xấu. */
function sqlLaHangVuaVe(slExpr, tenExpr, ngayCoHangExpr, asOfParam) {
  return `(coalesce(${slExpr}, 0) = 0 AND ${ngayCoHangExpr} > ${asOfParam}::date - (${sqlTuoiMaDays(tenExpr)}))`;
}

function sqlLaCheTacMoiVe(slExpr, tenExpr, ngayVeExpr) {
  return `(coalesce(${slExpr}, 0) = 0 AND ${ngayVeExpr} IS NOT NULL AND ${sqlSpuLaCheTac(tenExpr)})`;
}

function sqlNgayTaoDuTuoiPk(ngayTaoExpr, asOfParam, tenExpr) {
  const days = sqlTuoiMaDays(tenExpr);
  return `(${ngayTaoExpr} IS NULL OR ${ngayTaoExpr} <= (${asOfParam}::date - (${days}) * INTERVAL '1 day')::date)`;
}

/**
 * CTE dpk: danh mục SPU với phân khúc tính TẠI NGÀY CHỐT — cùng quy tắc trang Tồn kho cuối kỳ (VN, gộp mọi kho).
 * dim_spu.phan_khuc luôn tính theo hôm nay nên lệch khi lọc kỳ cũ. Global: có `moc` (YYYY-MM-DD) thì tính tại ngày đó, không có thì giữ nhãn của dim_spu.
 */
function sqlDimPkTaiNgayCte(asOfParam, moc = null) {
  if (currentSchema() !== 'vietnam') return `dpk AS MATERIALIZED (SELECT * FROM ${sqlDimPkGlobal(moc)} dg)`;
  return `dpk_ban AS (
      SELECT f.spu_key, ${sqlSumSlInPkWindow('f.so_luong', 'f.ngay', asOfParam, 'd.ten_san_pham', 'f.kho')} AS sl_30
      FROM ${fq('fact_doanh_thu_moi_nhat')} f
      JOIN ${fq('dim_spu')} d ON d.spu_key = f.spu_key
      WHERE ${sqlMetricBanOuterWhere('f.ngay', asOfParam)}
      GROUP BY f.spu_key
    ),
    dpk AS MATERIALIZED (
      SELECT d.spu_key, d.ten_san_pham, d.chung_loai, d.chung_loai_pos, d.loai_ma, d.ma_cu_moi, d.ngay_tao_ma,
             d.loai_tru_doanh_thu, d.loai_tru_ton,
             CASE WHEN d.phan_khuc IN ('Mã trung gian', 'Dịch vụ/Đặt hàng', 'Xi') THEN d.phan_khuc
                  WHEN ${sqlLaHangMoi('b.sl_30', 'd.ngay_tao_ma', asOfParam, 'd.ten_san_pham')}
                    OR ${sqlLaHangVuaVe('b.sl_30', 'd.ten_san_pham', 've.ngay_co_hang', asOfParam)} THEN 'Hàng mới'
                  ELSE ${sqlPkFromSlBan('b.sl_30', 'd.ten_san_pham')} END AS phan_khuc
      FROM ${fq('dim_spu')} d
      LEFT JOIN dpk_ban b ON b.spu_key = d.spu_key
      LEFT JOIN ${sqlVeKhoChuaDu60(asOfParam, true)} ve ON ve.spu_key = d.spu_key
    )`;
}

function overviewPkLuongBanFromByPk(byPkRows) {
  return (byPkRows || []).map((r) => ({
    phan_khuc: r.phan_khuc,
    dt: Number(r.dt) || 0,
    gt_ton: Number(r.gt_ton) || 0,
  }));
}

/** Mã mới/cũ gắn theo ngày bán (khớp Sapo hơn dim tĩnh). Global vẫn dùng dim.ma_cu_moi. */
function sqlMaCuMoiAtSale(fAlias = 'f', dimAlias = 'dx', createdAlias = 'cr') {
  if (currentSchema() !== 'vietnam') {
    return `coalesce(nullif(btrim(${dimAlias}.ma_cu_moi),''),'Mã cũ')`;
  }
  const d = maMoiProductDays();
  // Sapo: tuổi SP tính theo ngày dòng DT; có bán vẫn Mã mới. (Lọc tồn trước ngày tạo chỉ trên dim_spu.)
  return `CASE
    WHEN ${createdAlias}.ngay_tao IS NOT NULL
      AND ${createdAlias}.ngay_tao >= ${fAlias}.ngay - INTERVAL '${d} days'
    THEN 'Mã mới' ELSE 'Mã cũ' END`;
}

/** Global: bỏ luôn các mã đang nằm trong «Danh sách đang bỏ» bên Việt Nam
 *  (dịch vụ/đặt hàng, mã trung gian, hộp/phụ kiện, danh sách loại trừ) — cùng hệ mã SPU. */
function sqlVnBoSpuNotIn(spuExpr) {
  if (currentSchema() !== 'global') return '';
  return `AND upper(btrim(coalesce(${spuExpr}, ''))) NOT IN (
      SELECT upper(btrim(vd.spu_key)) FROM vietnam.dim_spu vd
      WHERE vd.spu_key IS NOT NULL
        AND (coalesce(vd.phan_khuc, '') IN ('Mã trung gian', 'Dịch vụ/Đặt hàng')
             OR coalesce(vd.loai_ma, 'Sản phẩm') <> 'Sản phẩm'
             OR coalesce(vd.loai_tru_doanh_thu, false)))`;
}

/** Mã loại khỏi Tổng SPU + DT/đơn (thủ công) — bộ đo ni / phụ kiện gán tay */
// C500391 = bộ đo ni; NRB001, MR01, MR02 = nước rửa bạc (quà kèm)
const SPU_BO_THU_CONG = ['C500391', 'NRB001', 'MR01', 'MR02'];
const SPU_BO_THU_CONG_SQL = SPU_BO_THU_CONG.map((s) => `'${s}'`).join(',');

/** Luôn giữ trong DT (Xi vàng) dù loai_ma=Khác/Dịch vụ hoặc phan_khuc bị seed lại */
const SPU_GIU_DT = ['DỊCH VỤ XI VÀNG VÀNG TRANG SỨC'];
const SPU_GIU_DT_SQL = SPU_GIU_DT.map((s) => `'${s.replace(/'/g, "''")}'`).join(',');

function sqlGiuDtPred(spuExpr, tenExpr) {
  return `(${spuExpr} IN (${SPU_GIU_DT_SQL}) OR upper(coalesce(${tenExpr},'')) = 'XIVANGVANG')`;
}

/** Bộ lọc Kho có thể gồm nhiều kho, nối bằng «|» (vd. hai kho Nhật). */
function laNhieuKho(kho) {
  return String(kho || '').includes('|');
}

/** Vế phải của «cột kho = …» khi tham số `ref` đang giữ giá trị lọc `kho`. */
function sqlGiaTriKho(ref, kho) {
  return laNhieuKho(kho) ? `ANY(string_to_array(${ref}::text, '|'))` : ref;
}

function pushKho(params, kho) {
  return sqlGiaTriKho(pushParams(params, kho), kho);
}

/** Cột kho thuộc cùng nhóm với (các) kho đang lọc — hai kho Nhật là một nhóm. */
function sqlThuocNhomKho(col, ref, kho) {
  return laNhieuKho(kho)
    ? `${sqlNhomKho(col)} IN (SELECT ${sqlNhomKho('k.ten')} FROM unnest(string_to_array(${ref}::text, '|')) k(ten))`
    : `${sqlNhomKho(col)} = ${sqlNhomKho(`${ref}::text`)}`;
}

function pushParams(params, value) {
  params.push(value);
  return `$${params.length}`;
}

/** Vế phải của «cột = …» cho bộ lọc phân khúc / phân nhóm: một mục, hoặc nhiều mục nối bằng «|». */
function pushMuc(params, value) {
  const ref = pushParams(params, value);
  return String(value).includes('|') ? `ANY(string_to_array(${ref}::text, '|'))` : ref;
}

function sqlInList(params, values) {
  if (!values.length) return null;
  return values.map((v) => pushParams(params, v)).join(', ');
}

function isBoThuCong(spuKey) {
  return SPU_BO_THU_CONG.includes(String(spuKey || '').toUpperCase());
}

/** Kho + phân khúc + phân nhóm + mã cũ/mới + SPU. Trả join/where gắn vào fact alias.
 *  opts.skipKho = true khi bảng không có cột kho (vd. fact_po). */
/** DT chốt Product — cùng nguồn KPI «Doanh thu» trên Overview (fact_doanh_thu). */
function sqlOverviewDtChotSelect(alias = 'f', dimAlias = 'dfl') {
  return `coalesce(sum(${alias}.order_revenue_vnd),0)::float`;
}

function sqlOverviewDtChotFromJoin(q, params, factAlias = 'f', dimAlias = 'dfl') {
  const ff = factFilters(q, params, factAlias, dimAlias);
  const dimKpi = ensureDimJoin(ff, factAlias, dimAlias);
  return { ff, dimKpi, join: dimKpi.join, dim: dimKpi.dim, where: ff.where };
}

/** Lọc phân khúc. Tổng quan Global đưa sẵn danh sách mã tính tại ngày chốt (_pk_spu) vì nhãn trong dim_spu cũ. */
function sqlLocPhanKhuc(q, params, alias) {
  if (Array.isArray(q._pk_spu)) return ` AND ${alias}.spu_key = ANY(${pushParams(params, q._pk_spu)}::text[])`;
  return ` AND ${alias}.phan_khuc = ${pushMuc(params, q.phan_khuc)}`;
}

function factFilters(q, params, alias = 'f', dimAlias = 'dfl', opts = {}) {
  let join = '';
  let where = '';
  if (!opts.skipKho && q.kho && q.kho !== 'All') {
    where += ` AND ${alias}.kho = ${pushKho(params, q.kho)}`;
  }
  if (q.spu && q.spu !== 'All') {
    where += ` AND ${alias}.spu_key = ${pushParams(params, q.spu)}`;
  }
  const needPk = q.phan_khuc && q.phan_khuc !== 'All';
  const needNhom = q.phan_nhom && q.phan_nhom !== 'All';
  const needMa = q.ma_cu_moi && q.ma_cu_moi !== 'All';
  if (needPk || needNhom || needMa) {
    join = ` JOIN ${fq('dim_spu')} ${dimAlias} ON ${dimAlias}.spu_key = ${alias}.spu_key`;
    if (needPk) where += sqlLocPhanKhuc(q, params, dimAlias);
    if (needNhom) where += ` AND ${dimAlias}.chung_loai = ${pushMuc(params, q.phan_nhom)}`;
    if (needMa) {
      where += ` AND coalesce(nullif(btrim(${dimAlias}.ma_cu_moi),''),'Mã cũ') = ${pushParams(params, q.ma_cu_moi)}`;
    }
  }
  return { join, where };
}

function dimWhere(q, params, alias = 'd') {
  let where = '';
  if (q.phan_khuc && q.phan_khuc !== 'All') {
    where += sqlLocPhanKhuc(q, params, alias);
  }
  if (q.phan_nhom && q.phan_nhom !== 'All') {
    where += ` AND ${alias}.chung_loai = ${pushMuc(params, q.phan_nhom)}`;
  }
  if (q.ma_cu_moi && q.ma_cu_moi !== 'All') {
    where += ` AND coalesce(nullif(btrim(${alias}.ma_cu_moi),''),'Mã cũ') = ${pushParams(params, q.ma_cu_moi)}`;
  }
  if (q.spu && q.spu !== 'All') {
    where += ` AND ${alias}.spu_key = ${pushParams(params, q.spu)}`;
  }
  return where;
}

/**
 * Tổng SPU active theo kỳ filter: có bán trong [from,to] HOẶC còn tồn ngày chốt trong kỳ.
 * Không dùng cờ dim_spu.active (dễ lệch khi nạp thêm tháng — vd. 206 thay vì ~190 cho 1–20/11).
 */
/** tonAsOf: ngày tồn chốt đã tính sẵn — tránh correlated subquery max(ngay) từng SPU. */
function spuActiveTrongKy(params, from, to, alias = 'd', kho, tonAsOf) {
  const pFrom = pushParams(params, from);
  const pTo = pushParams(params, to);
  let khoBan = '';
  let khoTon = '';
  let khoTonMax = '';
  if (kho && kho !== 'All') {
    const k = pushKho(params, kho);
    khoBan = ` AND f.kho = ${k}`;
    khoTon = ` AND t.kho = ${k}`;
    khoTonMax = ` AND t2.kho = ${k}`;
  }
  const tonDay = tonAsOf
    ? `${pushParams(params, tonAsOf)}::date`
    : `(SELECT max(t2.ngay) FROM ${fq('fact_ton_kho_moi_nhat')} t2
        WHERE t2.ngay BETWEEN ${pFrom}::date AND ${pTo}::date ${khoTonMax})`;
  return `
    AND (
      EXISTS (
        SELECT 1 FROM ${fq('fact_doanh_thu_moi_nhat')} f
        WHERE f.spu_key = ${alias}.spu_key
          AND f.ngay BETWEEN ${pFrom}::date AND ${pTo}::date
          ${khoBan}
          AND (
            coalesce(f.so_luong,0) <> 0
            OR coalesce(f.don_chot,0) <> 0
            OR coalesce(f.order_revenue_vnd,0) <> 0
          )
      )
      OR EXISTS (
        SELECT 1 FROM ${fq('fact_ton_kho_moi_nhat')} t
        WHERE t.spu_key = ${alias}.spu_key
          ${khoTon}
          AND t.ngay = ${tonDay}
          AND coalesce(t.inventory_qty,0) <> 0
      )
    )`;
}

/** 2 lần quét fact — thay EXISTS theo từng dòng dim (nhanh hơn nhiều trên VN). */
function sqlSpuActiveCte(params, from, to, kho, tonAsOf) {
  const pFrom = pushParams(params, from);
  const pTo = pushParams(params, to);
  let khoBan = '';
  let khoTon = '';
  let khoTonMax = '';
  if (kho && kho !== 'All') {
    const k = pushKho(params, kho);
    khoBan = ` AND f.kho = ${k}`;
    khoTon = ` AND t.kho = ${k}`;
    khoTonMax = ` AND t2.kho = ${k}`;
  }
  const tonDay = tonAsOf
    ? `${pushParams(params, tonAsOf)}::date`
    : `(SELECT max(t2.ngay) FROM ${fq('fact_ton_kho_moi_nhat')} t2
        WHERE t2.ngay BETWEEN ${pFrom}::date AND ${pTo}::date ${khoTonMax})`;
  return `spu_active AS (
    SELECT DISTINCT f.spu_key
    FROM ${fq('fact_doanh_thu_moi_nhat')} f
    WHERE f.ngay BETWEEN ${pFrom}::date AND ${pTo}::date ${khoBan}
      AND (
        coalesce(f.so_luong, 0) <> 0
        OR coalesce(f.don_chot, 0) <> 0
        OR coalesce(f.order_revenue_vnd, 0) <> 0
      )
    UNION
    SELECT DISTINCT t.spu_key
    FROM ${fq('fact_ton_kho_moi_nhat')} t
    WHERE t.ngay = ${tonDay} ${khoTon}
      AND coalesce(t.inventory_qty, 0) <> 0
  )`;
}

function isOverviewSpuOnly(q) {
  return (
    q.spu &&
    q.spu !== 'All' &&
    (!q.phan_khuc || q.phan_khuc === 'All') &&
    (!q.phan_nhom || q.phan_nhom === 'All') &&
    (!q.ma_cu_moi || q.ma_cu_moi === 'All')
  );
}

function daysInclusive(min, max) {
  const out = [];
  if (!min || !max || min > max) return out;
  for (let d = min; d <= max; ) {
    out.push(d);
    const dt = new Date(`${d}T12:00:00Z`);
    dt.setUTCDate(dt.getUTCDate() + 1);
    d = dt.toISOString().slice(0, 10);
  }
  return out;
}

/** POS «Loại trừ đã hoàn / đã hủy» — dùng cho KPI Số đơn / Số sản phẩm. */
const SQL_EXCL_HUY_HOAN = `('canceled','returned')`;

/** Đơn chốt trong kỳ, chưa có ngày xuất — Global POS vs Sapo VN (`pending`). */
function sqlChotChuaXuatPred(orderAlias = 'o') {
  const x = orderAlias;
  if (currentSchema() === 'vietnam') {
    return `${x}.ngay_xuat IS NULL
      AND ${x}.trang_thai_ten NOT IN ${SQL_EXCL_HUY_HOAN}
      AND ${x}.trang_thai_ten <> 'delivered'`;
  }
  return `${x}.ngay_xuat IS NULL
    AND ${x}.trang_thai_ten NOT IN ${SQL_EXCL_HUY_HOAN}
    AND ${x}.trang_thai_ten <> 'delivered'`;
}

/** Ngày sự kiện hủy/hoàn — Global POS + VN Sapo (cập nhật TT, không ngày chốt). */
function sqlNgayHuy(orderAlias = 'o') {
  return `coalesce(${orderAlias}.ngay_huy, ${orderAlias}.ngay)`;
}

function sqlNgayHoan(orderAlias = 'o') {
  return `coalesce(${orderAlias}.ngay_hoan, ${orderAlias}.ngay)`;
}

function sqlNgayHoan1p(orderAlias = 'o') {
  return `coalesce(${orderAlias}.ngay_hoan_1p, ${orderAlias}.ngay)`;
}

function sqlHuyTrongKyPred(orderAlias = 'o', pFrom = '$1', pTo = '$2') {
  return `${orderAlias}.trang_thai_ten = 'canceled'
    AND ${sqlNgayHuy(orderAlias)} BETWEEN ${pFrom}::date AND ${pTo}::date`;
}

function sqlHoanTrongKyPred(orderAlias = 'o', pFrom = '$1', pTo = '$2') {
  return `${orderAlias}.trang_thai_ten = 'returned'
    AND ${sqlNgayHoan(orderAlias)} BETWEEN ${pFrom}::date AND ${pTo}::date`;
}

function sqlHoan1pTrongKyPred(orderAlias = 'o', pFrom = '$1', pTo = '$2') {
  return `${orderAlias}.trang_thai_ten = 'part_returned'
    AND ${sqlNgayHoan1p(orderAlias)} BETWEEN ${pFrom}::date AND ${pTo}::date`;
}

/** Hoàn (+ hoàn 1 phần) trong kỳ — theo ngày cập nhật trạng thái. */
function sqlHoanAllTrongKyPred(orderAlias = 'o', pFrom = '$1', pTo = '$2') {
  return `(
    ${sqlHoanTrongKyPred(orderAlias, pFrom, pTo)}
    OR ${sqlHoan1pTrongKyPred(orderAlias, pFrom, pTo)}
  )`;
}

/** Đơn đã giao thành công (VN: delivered = fulfilled + paid). Không dùng cho KPI «sale chốt đơn». */
function sqlOrderChotDtPred(orderAlias = 'o') {
  if (currentSchema() === 'global') {
    return `${orderAlias}.trang_thai_ten NOT IN ${SQL_EXCL_HUY_HOAN}`;
  }
  return `${orderAlias}.trang_thai_ten IN ('delivered','shipped','received_money')`;
}

/** Tiền đơn ở DT chốt / xuất: giá trị ban đầu, chỉ trừ phần trùng của đơn đổi hàng. Cột ảo do donDoi.js / donDoiGlobal.js thêm vào. */
function sqlTienGoc(orderAlias = 'o') {
  return `${orderAlias}.tien_goc`;
}

/** Đơn sàn Việt Nam hủy khi chưa xuất kho: không tính vào chốt (tiền và số đơn đã bỏ ở donDoi.js, đây để bỏ số lượng chốt). */
function sqlSanHuyPred(orderAlias = 'o') {
  if (currentSchema() !== 'vietnam') return 'false';
  return `(${orderAlias}.kenh IN ('tiktokshop','shopee','lazada','tiki') AND ${orderAlias}.trang_thai_ten = 'canceled' AND ${orderAlias}.ngay_xuat IS NULL)`;
}

/** Tiền ở DT xuất: hàng đã rời kho là tính đủ, kể cả cả hai đơn của khách đổi hàng (chốt 28/12/2026). Số đơn xuất cũng không lọc dem_don. */
function tienXuat(bieuThuc, orderAlias = 'o') {
  // Global: hs_xuat đổi sang tỷ giá ngày xuất (tyGiaNgay.js).
  return bieuThuc.replaceAll(sqlTienGoc(orderAlias), currentSchema() === 'vietnam' ? `${orderAlias}.tong_tien` : `(${orderAlias}.tong_sau_giam * ${orderAlias}.hs_xuat)`);
}

/** Đơn còn tính là bán (bỏ hủy/hoàn): dùng cho số lượng bán, khách hàng, tồn xấu. DT chốt và DT xuất KHÔNG dùng. */
function sqlDonConTinhPred(orderAlias = 'o') {
  if (currentSchema() === 'vietnam') {
    return `${orderAlias}.trang_thai_ten NOT IN ('canceled','returned','part_returned')`;
  }
  return sqlOrderChotDtPred(orderAlias);
}

/** Đơn đang chờ xuất (badge chờ hàng PO theo SPU). */
function sqlDonChoHangPred(orderAlias = 'o') {
  const x = orderAlias;
  if (currentSchema() === 'vietnam') {
    return `${x}.ngay_xuat IS NULL AND ${x}.trang_thai_ten = 'pending'`;
  }
  return `${x}.trang_thai_ten = 'waitting'`;
}

/** JOIN dim_customer theo kh_key (= customer_id hoặc SĐT trên VN). */
function sqlJoinDimCustomerOnKhKey(khKeyExpr, dcAlias = 'dc_kh') {
  if (currentSchema() !== 'vietnam') return '';
  const dc = fq('dim_customer');
  return ` LEFT JOIN ${dc} ${dcAlias} ON (
    ${dcAlias}.customer_key::text = ${khKeyExpr}
    OR (nullif(btrim(${khKeyExpr}), '') IS NOT NULL AND btrim(${dcAlias}.phone) = btrim(${khKeyExpr}))
  )`;
}

function sqlKhBucketExpr(orderAlias = 'o') {
  return `coalesce(nullif(btrim(${orderAlias}.bill_phone),''), nullif(btrim(${orderAlias}.customer_id),''), ${orderAlias}.order_id)`;
}

/** Khớp dòng KH đã gộp (kh_key hoặc customer_id / SĐT trùng mã bấm). */
function sqlKhBucketMatch(orderAlias = 'o', param = '$3') {
  const kh = sqlKhBucketExpr(orderAlias);
  const cid = `nullif(btrim(${orderAlias}.customer_id), '')`;
  const ph = `nullif(btrim(${orderAlias}.bill_phone), '')`;
  return `(${kh} = ${param} OR ${cid} = ${param} OR ${ph} = ${param})`;
}

/** Tên KH: bill_name trên đơn, fallback full_name khi đã JOIN dc_kh. */
function sqlTenKhExpr(billNameExpr, dcAlias = 'dc_kh') {
  const bn = billNameExpr;
  if (currentSchema() !== 'vietnam') return bn;
  return `coalesce(${bn}, nullif(btrim(${dcAlias}.full_name), ''))`;
}

/** DT điều hành: trang sức + Xi + mã trung gian; loại DV, hộp/phụ kiện, bộ đo ni. */
function notDichVuDtPred(alias = 'd') {
  return `(
    ${sqlGiuDtPred(`${alias}.spu_key`, `${alias}.ten_san_pham`)}
    OR coalesce(${alias}.phan_khuc,'') = 'Mã trung gian'
    OR (
      coalesce(${alias}.loai_ma, 'Sản phẩm') = 'Sản phẩm'
      AND coalesce(${alias}.phan_khuc,'') <> 'Dịch vụ/Đặt hàng'
      AND coalesce(${alias}.loai_ma,'') <> 'Hộp/Phụ kiện'
      AND coalesce(${alias}.loai_tru_doanh_thu, false) = false
      AND upper(coalesce(${alias}.spu_key,'')) NOT IN (${SPU_BO_THU_CONG_SQL})
      AND coalesce(${alias}.ten_san_pham,'') !~* 'b[oộ][[:space:]]*đo[[:space:]]*ni|bo[[:space:]]*do[[:space:]]*ni'
    )
  )`;
}

function notDichVuDt(alias = 'd') {
  return ` AND ${notDichVuDtPred(alias)}`;
}

/** DT chốt Overview: trang sức + Xi + mã trung gian (% kỳ); KPI riêng chỉ cảnh báo DT chưa gắn SPU. */
function sqlOverviewDtChotPred(dimAlias = 'd') {
  return notDichVuDtPred(dimAlias);
}

function overviewDtChotWhere(dimAlias = 'd') {
  return ` AND ${sqlOverviewDtChotPred(dimAlias)}`;
}

/** Phễu KPI/daily chốt: Global POS = fact; VN Sapo = đơn (cùng Overview). */
function pheuDtChotFromFact(q, doTheo, hasSlice) {
  return (
    currentSchema() === 'global' &&
    !hasSlice &&
    !(q.trang_thai && q.trang_thai !== 'All')
  );
}

function pheuDtChotFromOrders(q, doTheo, hasSlice) {
  return (
    currentSchema() === 'vietnam' &&
    doTheo === 'phat_sinh' &&
    !hasSlice &&
    !(q.trang_thai && q.trang_thai !== 'All')
  );
}

function sqlOverviewDtChotFactAgg(q, params) {
  const ff = factFilters(q, params, 'f');
  const dim = ensureDimJoin(ff);
  const sql = `
    SELECT coalesce(sum(f.order_revenue_vnd),0)::float AS dt
    FROM ${sqlNguonDtTheoMa(['$1', '$2'], q)} f
    ${dim.join}
    WHERE f.ngay BETWEEN $1::date AND $2::date ${ff.where}
    ${overviewDtChotWhere(dim.dim)}`;
  return { sql, params };
}

function sqlOverviewDtChotFactDaily(q, params) {
  const ff = factFilters(q, params, 'f');
  const dim = ensureDimJoin(ff);
  return `
    SELECT f.ngay::text AS ngay,
           coalesce(sum(f.order_revenue_vnd),0)::float AS dt_chot
    FROM ${sqlNguonDtTheoMa(['$1', '$2'], q)} f
    ${dim.join}
    WHERE f.ngay BETWEEN $1::date AND $2::date ${ff.where}
    ${overviewDtChotWhere(dim.dim)}
    GROUP BY f.ngay ORDER BY f.ngay`;
}

function overviewHasDimDtFilter(q) {
  return (
    (q.phan_khuc && q.phan_khuc !== 'All') ||
    (q.phan_nhom && q.phan_nhom !== 'All') ||
    (q.ma_cu_moi && q.ma_cu_moi !== 'All') ||
    (q.spu && q.spu !== 'All')
  );
}

/** KPI DT chốt tổng: VN (Sapo) theo đơn; Global (Pancake POS) theo fact_doanh_thu. */
function overviewDtChotKpiFromOrders(q) {
  return currentSchema() === 'vietnam' && !overviewHasDimDtFilter(q);
}

/** DT chốt KPI VN — Sapo ngày tạo đơn; tong_sau_giam phân bổ dòng (trừ hộp/DV/bộ đo ni). */
function sqlOverviewDtChotOrderAgg(q, params) {
  const o = 'o';
  let where = `WHERE ${o}.ngay BETWEEN $1::date AND $2::date`;
  if (q.kho && q.kho !== 'All') {
    where += ` AND ${o}.kho = ${pushKho(params, q.kho)}`;
  }
  where += sqlOverviewOrderScope(q, params, o);
  return `
    SELECT coalesce(sum(${sqlOrderDtClean(o)}),0)::float AS dt
    FROM ${fq('fact_don_hang_moi_nhat')} ${o}
    ${sqlJoinOrderDtClean(o)}
    ${where}`;
}

function sqlOverviewDtChotOrderDaily(q, params) {
  const o = 'o';
  let where = `WHERE ${o}.ngay BETWEEN $1::date AND $2::date`;
  if (q.kho && q.kho !== 'All') {
    where += ` AND ${o}.kho = ${pushKho(params, q.kho)}`;
  }
  where += sqlOverviewOrderScope(q, params, o);
  return `
    SELECT ${o}.ngay::text AS ngay,
           coalesce(sum(${sqlOrderDtClean(o)}),0)::float AS dt
    FROM ${fq('fact_don_hang_moi_nhat')} ${o}
    ${sqlJoinOrderDtClean(o)}
    ${where}
    GROUP BY ${o}.ngay ORDER BY ${o}.ngay`;
}

/**
 * Có lọc theo mã (phân khúc / nhóm / mã cũ-mới / SPU): planner đi từ danh sách mã và tra index — nhanh sẵn.
 * Khi đó KHÔNG được ép «lọc ngày trước» (OFFSET 0): nó quét lại cả kỳ cho từng mã (đo: Tổng quan VN lọc PK 17s → 120s).
 */
function coLocTheoMa(q) {
  return ['phan_khuc', 'phan_nhom', 'ma_cu_moi', 'spu'].some((k) => q[k] && q[k] !== 'All');
}

/**
 * Nguồn DT theo mã (alias f): chia tiền đơn xuống từng dòng, bỏ đơn chỉ có hộp — cùng cách tính DT chốt Tổng quan.
 * Tiền và số đơn gồm cả đơn hủy/hoàn; so_luong thì không (so_luong_chot mới gồm). thuc = true: bỏ hẳn đơn hủy/hoàn.
 */
function sqlNguonDtTheoMa(range, q, thuc = false) {
  if (currentSchema() !== 'vietnam') return thuc ? fq('fact_doanh_thu_moi_nhat') : SQL_DT_CHOT_GLOBAL;
  // range = [từ, đến] trùng điều kiện f.ngay bên ngoài: lọc đơn theo ngày TRƯỚC khi nối dòng đơn + dim_spu.
  // OFFSET 0 chặn planner gộp subquery (nếu gộp, nó quét hết ~175k dòng đơn mọi ngày rồi mới lọc — chậm 2–5 lần).
  const orders = range && q && !coLocTheoMa(q) && !(q.kho && q.kho !== 'All')
    ? `(SELECT * FROM ${fq('fact_don_hang_moi_nhat')} WHERE ngay BETWEEN ${range[0]}::date AND ${range[1]}::date OFFSET 0)`
    : fq('fact_don_hang_moi_nhat');
  return `(
    SELECT o.ngay, o.kho, ct.spu_key, CASE WHEN ${sqlDonConTinhPred('o')} THEN ct.so_luong ELSE 0 END AS so_luong, CASE WHEN ${sqlSanHuyPred('o')} THEN 0 ELSE ct.so_luong END AS so_luong_chot, ${thuc ? '1' : 'CASE WHEN o.dem_don THEN 1 ELSE 0 END'} AS don_chot,
           CASE WHEN coalesce(_odc.rev_all,0) > 0 AND (${DV_LINE_OK})
                THEN ${thuc ? 'o.tong_sau_giam' : sqlTienGoc('o')} * (${ODC_LINE_REV} / _odc.rev_all) ELSE 0 END AS order_revenue_vnd
    FROM ${orders} o
    ${sqlJoinOrderDtClean('o')}
    JOIN ${fq('fact_don_hang_ct_moi_nhat')} ct ON ct.order_id = o.order_id
    LEFT JOIN ${fq('dim_spu')} d ON d.spu_key = ct.spu_key
    WHERE ${thuc ? sqlDonConTinhPred('o') : 'TRUE'}
      AND ${sqlDonCoHang('o')}
  )`;
}

/** Donut mã cũ/mới VN — cùng DT chốt đơn như KPI (không cộng fact_doanh_thu thô). */
function sqlOverviewByMaOrderAgg(q, params) {
  const o = 'o';
  const dAge = maMoiProductDays();
  let where = `WHERE ${o}.ngay BETWEEN $1::date AND $2::date`;
  if (q.kho && q.kho !== 'All') {
    where += ` AND ${o}.kho = ${pushKho(params, q.kho)}`;
  }
  where += sqlOverviewOrderScope(q, params, o);
  const maLbl = `CASE
    WHEN cr.ngay_tao IS NOT NULL
      AND cr.ngay_tao >= ${o}.ngay - INTERVAL '${dAge} days'
    THEN 'Mã mới' ELSE 'Mã cũ' END`;
  const lineRev =
    'greatest(coalesce(ct.so_luong,0)*coalesce(ct.gia_niem_yet,0)-coalesce(ct.tong_giam_dong,0),0)';
  return `
    SELECT ma_cu_moi, coalesce(sum(amt), 0)::float AS dt
    FROM (
      SELECT ${maLbl} AS ma_cu_moi,
             CASE WHEN coalesce(_odc.rev_all, 0) > 0
             THEN ${sqlTienGoc(o)} * (${lineRev} / _odc.rev_all)
             ELSE 0 END AS amt
      FROM ${fq('fact_don_hang_moi_nhat')} ${o}
      ${sqlJoinOrderDtClean(o)}
      JOIN ${fq('fact_don_hang_ct_moi_nhat')} ct ON ct.order_id = ${o}.order_id
      LEFT JOIN ${fq('dim_spu')} d ON d.spu_key = ct.spu_key
      LEFT JOIN (
        SELECT p.spu AS spu_key, min(p.created_at)::date AS ngay_tao
        FROM ${fq('dim_product')} p GROUP BY 1
      ) cr ON cr.spu_key = ct.spu_key
      ${where}
        AND ct.spu_key IS NOT NULL AND btrim(ct.spu_key) <> ''
      UNION ALL
      SELECT 'Mã cũ' AS ma_cu_moi, ${sqlTienGoc(o)} AS amt
      FROM ${fq('fact_don_hang_moi_nhat')} ${o}
      ${sqlJoinOrderDtClean(o)}
      ${where} AND coalesce(_odc.rev_all, 0) <= 0
    ) z
    GROUP BY 1 ORDER BY dt DESC`;
}

/** Mã hộp / đơn hộp Sapo (HK*, H0*, tên «Hộp…») — không tính SL/KH. */
function sqlSpuNotHop(spuExpr = 'ct.spu_key') {
  return `upper(left(btrim(${spuExpr}), 2)) <> 'HK'`;
}

function sqlSpuNotHopPack(spuExpr = 'ct.spu_key', tenExpr = 'd.ten_san_pham') {
  return `${sqlSpuNotHop(spuExpr)}
    AND upper(left(btrim(${spuExpr}), 2)) <> 'H0'
    AND coalesce(${tenExpr},'') !~* '^h[ộo]p([[:space:]]|$)'`;
}

/**
 * SL hàng bán (ô «SL» / «Số SP»): bỏ hộp, khăn lau + nước rửa bạc (quà kèm)
 * và dịch vụ (đánh sáng, bảo hành, bộ đo ni, giấy đảm bảo…). Cần LEFT JOIN dim_spu alias dimAlias.
 */
function sqlSlHangBanPred(ctAlias = 'ct', dimAlias = 'dsl') {
  const ten = `coalesce(${ctAlias}.ten_san_pham,'')`;
  return `(
    ${sqlSpuNotHopPack(`coalesce(${ctAlias}.spu_key,'')`, ten)}
    AND ${ten} !~* 'kh[ăa]n[[:space:]]*lau|n[ưu][ớo]c[[:space:]]*r[ửu]a'
    AND coalesce(${dimAlias}.phan_khuc,'') <> 'Dịch vụ/Đặt hàng'
    AND coalesce(${dimAlias}.loai_ma,'') NOT IN ('Hộp/Phụ kiện','Khác/Dịch vụ')
    AND upper(coalesce(${ctAlias}.spu_key,'')) NOT IN (${SPU_BO_THU_CONG_SQL})
  )`;
}

/** Dòng hộp / khăn lau / nước rửa bạc (quà kèm) — cần LEFT JOIN dim_spu alias dimAlias. */
function sqlLaHopQuaPred(ctAlias = 'ct', dimAlias = 'd') {
  return `(
    coalesce(${dimAlias}.loai_ma,'') = 'Hộp/Phụ kiện'
    OR coalesce(nullif(btrim(${ctAlias}.ten_san_pham),''), ${dimAlias}.ten_san_pham, '')
       ~* '^h[ộo]p([[:space:]]|$)|kh[ăa]n[[:space:]]*lau|n[ưu][ớo]c[[:space:]]*r[ửu]a'
  )`;
}

/** Bỏ đơn CHỈ có hộp/khăn lau/nước rửa khỏi số đơn. Đơn không có dòng chi tiết vẫn giữ. */
function sqlDonKhongChiHop(orderAlias = 'o') {
  // Việt Nam, Đồ da: đếm mọi đơn như kế toán (chốt 28/12/2026).
  if (currentSchema() === 'vietnam') return 'TRUE';
  return sqlDonCoHang(orderAlias);
}

/** Bỏ đơn chỉ có hộp / khăn lau / nước rửa — bảng theo mã hàng vẫn dùng. */
function sqlDonCoHang(orderAlias = 'o') {
  // Đồ da: bỏ thêm đơn chỉ có bảo hành / dịch vụ, để số đơn cùng cách lọc với doanh thu (chốt 27/12/2026).
  if (laDoDa()) {
    return `(${sqlOrderHasHangBan(orderAlias)}
      OR NOT EXISTS (SELECT 1 FROM ${fq('fact_don_hang_ct_moi_nhat')} ctk WHERE ctk.order_id = ${orderAlias}.order_id))`;
  }
  return `(
    SELECT bool_and(${sqlLaHopQuaPred('cth', 'dh')})
    FROM ${fq('fact_don_hang_ct_moi_nhat')} cth
    LEFT JOIN ${fq('dim_spu')} dh ON dh.spu_key = cth.spu_key
    WHERE cth.order_id = ${orderAlias}.order_id
  ) IS NOT TRUE`;
}

function sqlKhKeyNotHop(khExpr) {
  return `upper(left(btrim(${khExpr}), 2)) <> 'HK'`;
}

function sqlOrderIdNotHop(orderIdExpr = 'o.order_id') {
  if (laDoDa()) return 'true'; // mã đơn Sapo cũng bắt đầu bằng HK (HK123456), không phải mã hộp
  return `upper(left(btrim(${orderIdExpr}), 2)) <> 'HK'`;
}

const DV_LINE_OK = `(
    ${sqlGiuDtPred('ct.spu_key', 'd.ten_san_pham')}
    OR coalesce(d.phan_khuc,'') = 'Mã trung gian'
    OR (
      coalesce(d.loai_ma,'') <> 'Hộp/Phụ kiện'
      AND coalesce(d.loai_tru_doanh_thu, false) = false
      AND upper(coalesce(ct.spu_key,'')) NOT IN (${SPU_BO_THU_CONG_SQL})
      AND coalesce(d.ten_san_pham,'') !~* 'b[oộ][[:space:]]*đo[[:space:]]*ni|bo[[:space:]]*do[[:space:]]*ni'
    )
  ) AND ${sqlSpuNotHopPack('ct.spu_key')}`;

/** Đơn có ≥1 dòng hàng bán (SP/TG) — bỏ đơn chỉ hộp/DV. */
function sqlOrderHasHangBan(orderAlias = 'o') {
  return `EXISTS (
    SELECT 1
    FROM ${fq('fact_don_hang_ct_moi_nhat')} ct
    LEFT JOIN ${fq('dim_spu')} d ON d.spu_key = ct.spu_key
    WHERE ct.order_id = ${orderAlias}.order_id
      AND ct.spu_key IS NOT NULL AND btrim(ct.spu_key) <> ''
      AND ${DV_LINE_OK}
  )`;
}

/**
 * Join tỷ lệ DT dòng sạch (loại DV/bộ đo ni) theo order_id.
 * LATERAL: chỉ cộng dòng của các đơn đã lọc (dùng index order_id), không
 * GROUP BY toàn bộ bảng chi tiết ở mỗi query.
 */
// Trước: LATERAL tính lại rev_all/rev_ok theo từng đơn mỗi request (rất nặng).
// Nay: JOIN matview mv_order_dt_clean đã gộp sẵn (refresh trong sync). _odc giữ
// nguyên tên cột rev_all/rev_ok nên sqlOrderDtClean và 29 chỗ gọi không phải đổi.
// Số liệu đã đối chiếu khớp 100% với LATERAL (chênh 0đ, 0 đơn lệch).
function sqlJoinOrderDtClean(orderAlias = 'o') {
  return `
    LEFT JOIN ${fq('mv_order_dt_clean')} _odc ON _odc.order_id = ${orderAlias}.order_id`;
}

/** Tiền một đơn. Việt Nam, Đồ da: tính cả hộp, dịch vụ, bảo hành trong đơn như kế toán (chốt 28/12/2026), riêng xuất và thành công cả phí ship (chốt 29/12/2026, cộng ở donDoi.js). Global: bỏ các món đó. */
function sqlOrderDtClean(orderAlias = 'o') {
  if (currentSchema() === 'vietnam') return `(${sqlTienGoc(orderAlias)})`;
  return `CASE WHEN coalesce(_odc.rev_all,0) > 0
               THEN ${sqlTienGoc(orderAlias)} * (_odc.rev_ok / _odc.rev_all)
               ELSE ${sqlTienGoc(orderAlias)} END`;
}

/** Như trên nhưng đã trừ đơn đổi / mất cọc: tiền thật của khách. */
function sqlOrderDtThuc(orderAlias = 'o') {
  return sqlOrderDtClean(orderAlias).replaceAll(sqlTienGoc(orderAlias), `${orderAlias}.tong_sau_giam`);
}

// Biểu thức doanh thu 1 dòng CT — DÙNG CHUNG giữa LATERAL và matview, để không lệch.
const ODC_LINE_REV = `greatest(coalesce(ct.so_luong,0)*coalesce(ct.gia_niem_yet,0)-coalesce(ct.tong_giam_dong,0),0)`;

// DDL matview precompute rev_all/rev_ok theo đơn — GIỐNG HỆT LATERAL trong
// sqlJoinOrderDtClean, chỉ gộp sẵn theo order_id (chỉ-đọc, suy từ dữ liệu có sẵn,
// không đụng bảng nguồn). Chạy trong runWithSchema(schema) để fq() đúng schema.
function mvOrderDtCleanDDL() {
  const mv = fq('mv_order_dt_clean');
  return {
    drop: `DROP MATERIALIZED VIEW IF EXISTS ${mv} CASCADE`,
    create: `CREATE MATERIALIZED VIEW ${mv} AS
      SELECT ct.order_id,
             sum(${ODC_LINE_REV})::float AS rev_all,
             sum(${ODC_LINE_REV}) FILTER (WHERE ${DV_LINE_OK})::float AS rev_ok
      FROM ${fq('fact_don_hang_ct_moi_nhat')} ct
      LEFT JOIN ${fq('dim_spu')} d ON d.spu_key = ct.spu_key
      GROUP BY ct.order_id`,
    index: `CREATE UNIQUE INDEX IF NOT EXISTS mv_order_dt_clean_order_id ON ${mv} (order_id)`,
    refresh: `REFRESH MATERIALIZED VIEW ${mv}`,
    name: mv,
  };
}

/** Một lần quét đơn VN: chốt kỳ này/kỳ trước, chart ngày, donut mã, xuất và thành công. */
function sqlOverviewVnRollup(q, params) {
  const lineRev =
    'greatest(coalesce(ct.so_luong,0)*coalesce(ct.gia_niem_yet,0)-coalesce(ct.tong_giam_dong,0),0)';
  let extra = '';
  if (q.kho && q.kho !== 'All') extra += ` AND o.kho = ${pushKho(params, q.kho)}`;
  extra += sqlOverviewOrderScope(q, params, 'o');
  const dAge = maMoiProductDays();
  const maLbl = `CASE
    WHEN cr.ngay_tao IS NOT NULL AND cr.ngay_tao >= o.ngay - INTERVAL '${dAge} days'
    THEN 'Mã mới' ELSE 'Mã cũ' END`;
  const clean = 'o.tien_goc'; // cả hộp, dịch vụ, bảo hành — xem sqlOrderDtClean
  const tcStatus = "o.trang_thai_ten <> 'canceled'"; // như sqlTcPred
  return `
    WITH base AS (
      SELECT o.order_id, o.ngay, o.tien_goc, o.tong_tien, o.tong_sau_giam, o.ngay_xuat, o.ngay_thanh_cong, o.trang_thai_ten, o.bu_tc
      FROM ${fq('fact_don_hang_moi_nhat')} o
      WHERE (
          (o.ngay BETWEEN $1::date AND $2::date OR o.ngay BETWEEN $3::date AND $4::date)
          OR (o.ngay_xuat IS NOT NULL AND o.ngay_xuat BETWEEN $3::date AND $2::date)
          OR (o.ngay_thanh_cong BETWEEN $3::date AND $2::date)
        )
        ${extra}
    ),
    ratios AS (
      SELECT m.order_id, m.rev_all::float AS rev_all, m.rev_ok::float AS rev_ok
      FROM ${fq('mv_order_dt_clean')} m
      WHERE m.order_id IN (SELECT order_id FROM base)
    ),
    ord AS (
      SELECT o.*, ${clean} AS dt_clean, ${tienXuat(clean)} AS dt_clean_xuat, ${tienTc(clean)} AS dt_clean_tc, coalesce(r.rev_all,0) AS rev_all
      FROM base o
      LEFT JOIN ratios r ON r.order_id = o.order_id
    ),
    ma AS (
      SELECT ma_cu_moi, coalesce(sum(amt),0)::float AS dt
      FROM (
        SELECT ${maLbl} AS ma_cu_moi,
               CASE WHEN o.rev_all > 0
                    THEN o.tien_goc * (${lineRev} / o.rev_all) ELSE 0 END AS amt
        FROM ord o
        JOIN ${fq('fact_don_hang_ct_moi_nhat')} ct ON ct.order_id = o.order_id
        LEFT JOIN ${fq('dim_spu')} d ON d.spu_key = ct.spu_key
        LEFT JOIN (
          SELECT p.spu AS spu_key, min(p.created_at)::date AS ngay_tao
          FROM ${fq('dim_product')} p GROUP BY 1
        ) cr ON cr.spu_key = ct.spu_key
        WHERE o.ngay BETWEEN $1::date AND $2::date
          AND ct.spu_key IS NOT NULL AND btrim(ct.spu_key) <> ''
        UNION ALL
        SELECT 'Mã cũ', o.tien_goc
        FROM ord o
        WHERE o.ngay BETWEEN $1::date AND $2::date AND o.rev_all <= 0
      ) z
      GROUP BY 1
    )
    SELECT
      coalesce(sum(dt_clean) FILTER (WHERE o.ngay BETWEEN $1::date AND $2::date),0)::float AS dt_cur,
      coalesce(sum(dt_clean) FILTER (WHERE o.ngay BETWEEN $3::date AND $4::date),0)::float AS dt_prev,
      coalesce(sum(dt_clean_xuat) FILTER (WHERE o.ngay_xuat IS NOT NULL AND o.ngay_xuat BETWEEN $1::date AND $2::date),0)::float AS dt_xuat,
      coalesce(sum(dt_clean_xuat) FILTER (WHERE o.ngay_xuat IS NOT NULL AND o.ngay_xuat BETWEEN $3::date AND $4::date),0)::float AS dt_xuat_prev,
      coalesce(sum(dt_clean_tc) FILTER (WHERE o.ngay_thanh_cong BETWEEN $1::date AND $2::date AND ${tcStatus}),0)::float AS dt_tc,
      coalesce(sum(dt_clean_tc) FILTER (WHERE o.ngay_thanh_cong BETWEEN $3::date AND $4::date AND ${tcStatus}),0)::float AS dt_tc_prev,
      coalesce((
        SELECT json_agg(json_build_object('ngay', d.ngay, 'dt', d.dt) ORDER BY d.ngay)
        FROM (
          SELECT o.ngay::text AS ngay, sum(o.dt_clean)::float AS dt
          FROM ord o
          WHERE o.ngay BETWEEN $3::date AND $2::date
          GROUP BY o.ngay
        ) d
      ), '[]'::json) AS daily,
      coalesce((
        SELECT json_agg(json_build_object('ma_cu_moi', m.ma_cu_moi, 'dt', m.dt) ORDER BY m.dt DESC)
        FROM ma m
      ), '[]'::json) AS by_ma
    FROM ord o`;
}

/** Tiền của đơn khi tính DT thành công. bu_tc: phần đã bị trừ sẵn phải cộng lại vì hàng trả có dòng trừ riêng (xem donDoi.js, donDoiGlobal.js). */
function tienTc(bieuThuc) {
  return bieuThuc.replace(/\bo\.(tien_goc|tong_sau_giam)\b/g, currentSchema() === 'vietnam' ? '(o.tong_sau_giam + o.bu_tc)' : '((o.tong_sau_giam + o.bu_tc) * o.hs_tc)'); // hs_tc: tỷ giá ngày giao (tyGiaNgay.js)
}

/** Đếm đơn thành công: đơn khách trả hết và dòng trừ hàng trả thì không đếm (xem donDoi.js, donDoiGlobal.js). */
function sqlDemTc(orderAlias = 'o') {
  return `${orderAlias}.dem_tc`;
}

/**
 * DT thành công: đã giao + khách nhận — theo ngày giao TC (ngay_thanh_cong), không theo ngày tạo đơn.
 */
function sqlTcPred(orderAlias, pFrom = '$1', pTo = '$2') {
  if (currentSchema() === 'global') {
    return `(
      ${orderAlias}.ngay_thanh_cong BETWEEN ${pFrom}::date AND ${pTo}::date
      AND ${orderAlias}.trang_thai_ten IN ('delivered','returned','part_returned','returning')
    )`; // khách đã nhận là tính đủ; món trả lại đã có dòng trừ riêng (chốt 31/12/2026)
  }
  return `(
    ${orderAlias}.ngay_thanh_cong BETWEEN ${pFrom}::date AND ${pTo}::date
    AND ${orderAlias}.trang_thai_ten <> 'canceled'
  )`; // giao xong là tính đủ, không cần thu đủ tiền (chốt 29/12/2026); món khách trả đã có dòng trừ riêng
}

/**
 * TC Phễu phát sinh / cầu nối — theo ngày thành công trong kỳ.
 * Identity: xuất_kỳ − chưa_TC + (xuất_trước & TC_kỳ) = TC_kỳ.
 */
function sqlTcEventPred(orderAlias, pFrom = '$1', pTo = '$2') {
  // Cùng điều kiện ô KPI.
  return sqlTcPred(orderAlias, pFrom, pTo);
}

/** DT xuất trong kỳ: mọi đơn đã rời kho theo ngày xuất, kể cả sau đó khách hủy / hoàn (chỉ trừ ở thành công). */
function sqlXuatKyPred(orderAlias, pFrom = '$1', pTo = '$2') {
  return `(${orderAlias}.ngay_xuat BETWEEN ${pFrom}::date AND ${pTo}::date)`;
}

/** Join dim nếu chưa có — dùng cho KPI doanh thu tổng. */
function ensureDimJoin(ff, factAlias = 'f', dimAlias = 'dfl') {
  if (ff.join) return { join: ff.join, dim: dimAlias };
  return {
    join: ` LEFT JOIN ${fq('dim_spu')} ${dimAlias} ON ${dimAlias}.spu_key = ${factAlias}.spu_key`,
    dim: dimAlias,
  };
}

function prevRange(from, to) {
  const a = new Date(`${from}T00:00:00Z`);
  const b = new Date(`${to}T00:00:00Z`);
  const days = Math.round((b - a) / 86400000) + 1;
  const prevTo = new Date(a);
  prevTo.setUTCDate(prevTo.getUTCDate() - 1);
  const prevFrom = new Date(prevTo);
  prevFrom.setUTCDate(prevFrom.getUTCDate() - (days - 1));
  const iso = (d) => d.toISOString().slice(0, 10);
  return { prevFrom: iso(prevFrom), prevTo: iso(prevTo), days };
}

/** Lọc đơn theo SPU / dim (overview đơn — tránh quét full CT). */
function sqlOverviewOrderScope(q, params, orderAlias = 'o') {
  const boHop = ` AND ${sqlDonKhongChiHop(orderAlias)}`;
  if (q.spu && q.spu !== 'All') {
    const p = pushParams(params, q.spu);
    return `${boHop} AND EXISTS (SELECT 1 FROM ${fq('fact_don_hang_ct_moi_nhat')} cx WHERE cx.order_id = ${orderAlias}.order_id AND cx.spu_key = ${p})`;
  }
  if (
    (q.phan_khuc && q.phan_khuc !== 'All') ||
    (q.phan_nhom && q.phan_nhom !== 'All') ||
    (q.ma_cu_moi && q.ma_cu_moi !== 'All')
  ) {
    const dw = dimWhere(q, params, 'd');
    if (!dw) return boHop;
    return `${boHop} AND EXISTS (
      SELECT 1 FROM ${fq('fact_don_hang_ct_moi_nhat')} cx
      JOIN ${fq('dim_spu')} d ON d.spu_key = cx.spu_key
      WHERE cx.order_id = ${orderAlias}.order_id ${dw}
    )`;
  }
  return boHop;
}

/** Cùng ngày tháng trước (vd 1–26/11 → 1–26/10) — dùng cho hủy/hoàn. */
function prevMonthAlign(from, to) {
  const shift = (ymd) => {
    const [y, m, d] = ymd.split('-').map(Number);
    let yy = y;
    let mm = m - 1;
    if (mm < 1) {
      mm = 12;
      yy -= 1;
    }
    const last = new Date(Date.UTC(yy, mm, 0)).getUTCDate();
    const dd = Math.min(d, last);
    return `${yy}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
  };
  return { prevFrom: shift(from), prevTo: shift(to) };
}

function periodDaysInclusive(from, to) {
  const a = new Date(`${from}T00:00:00Z`);
  const b = new Date(`${to}T00:00:00Z`);
  return Math.round((b - a) / 86400000) + 1;
}

/** Kỳ so sánh KPI — cùng ngày tháng trước (01–17/12 so 01–17/11), cả Global và VN. */
function overviewTrendPriorRange(from, to) {
  const periodDays = periodDaysInclusive(from, to);
  const { prevFrom, prevTo } = prevMonthAlign(from, to);
  return {
    prevFrom,
    prevTo,
    days: periodDays,
    label: 'cùng kỳ tháng trước',
  };
}

/**
 * Ngày cuối đã đủ đơn. Nạp lúc 9h sáng ngày 26 thì ngày 26 mới có vài đơn → trả 25.
 * Đủ = đơn của ngày đó được nạp sau khi ngày đó kết thúc (giờ VN), không dựa vào «hôm nay» vì có hôm không nạp.
 */
async function ngayDuDon() {
  const sql =
    currentSchema() === 'global'
      ? `SELECT ngay AS d, max(lan_tai) AS nap FROM ${fq('fact_don_hang_moi_nhat')}
         WHERE ngay = (SELECT max(ngay) FROM ${fq('fact_don_hang_moi_nhat')}) GROUP BY 1`
      : `SELECT date_key AS d, max(synced_at) AS nap FROM ${fq('fact_order')}
         WHERE date_key = (SELECT max(date_key) FROM ${fq('fact_order')}) GROUP BY 1`;
  const r = await dbQuery(
    `SELECT (CASE WHEN (x.nap AT TIME ZONE 'Asia/Ho_Chi_Minh')::date > x.d THEN x.d ELSE x.d - 1 END)::date::text AS ngay
     FROM (${sql}) x`
  );
  return r.rows[0]?.ngay || null;
}

async function filterOptions(q = {}) {
  const todayVn = new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' }).slice(0, 10);
  // Cascade: ma_cu_moi → kho → phan_khuc → phan_nhom. Lọc dim_spu theo filter trên.
  const buildWhere = (includePhanKhuc) => {
    const params = [];
    let w = '';
    if (q.ma_cu_moi && q.ma_cu_moi !== 'All') {
      w += ` AND coalesce(nullif(btrim(d.ma_cu_moi),''),'Mã cũ') = ${pushParams(params, q.ma_cu_moi)}`;
    }
    if (q.kho && q.kho !== 'All') {
      w += ` AND EXISTS (SELECT 1 FROM ${fq('fact_ton_kho_moi_nhat')} t
                         WHERE t.spu_key = d.spu_key AND t.kho = ${pushKho(params, q.kho)})`;
    }
    if (includePhanKhuc && q.phan_khuc && q.phan_khuc !== 'All') {
      w += ` AND d.phan_khuc = ${pushMuc(params, q.phan_khuc)}`;
    }
    return { w, params };
  };
  const pkBuilt = buildWhere(false);
  const nhomBuilt = buildWhere(true);
  const duDonPromise = ngayDuDon().catch(() => null); // lỗi thì dùng mốc dữ liệu mới nhất
  // Kho list theo schema hiện tại: Global cố định 4 kho; VN lấy từ fact đơn.
  const khoListPromise =
    currentSchema() === 'global'
      ? Promise.resolve({ rows: [
          { v: 'KHO NHẬT BẢN' },
          { v: 'KHO NHẬT BẢN KHÔNG VAT' },
          { v: 'KHO THÁI LAN' },
          { v: 'KHO MỸ' },
        ]})
      : dbQuery(
          `SELECT kho AS v, count(*) AS n
             FROM ${fq('fact_don_hang_moi_nhat')}
            WHERE kho IS NOT NULL AND btrim(kho) <> ''
              AND ngay >= $1::date
            GROUP BY kho
            ORDER BY n DESC`,
          [syncRangeMin()]
        );
  const [pkRes, nhomRes, rangeRes, khoRes] = await Promise.all([
    dbQuery(
      `SELECT DISTINCT d.phan_khuc AS v FROM ${fq('dim_spu')} d
       WHERE d.phan_khuc IS NOT NULL AND btrim(d.phan_khuc) <> '' ${pkBuilt.w}
       ORDER BY 1`,
      pkBuilt.params
    ),
    dbQuery(
      `SELECT DISTINCT d.chung_loai AS v FROM ${fq('dim_spu')} d
       WHERE d.chung_loai IS NOT NULL AND btrim(d.chung_loai) <> '' ${nhomBuilt.w}
       ORDER BY 1`,
      nhomBuilt.params
    ),
    dbQuery(
      `
      SELECT
        (SELECT min(ngay)::text FROM ${fq('fact_doanh_thu_moi_nhat')} WHERE ngay >= $1::date) AS min_dt,
        (SELECT max(ngay)::text FROM ${fq('fact_doanh_thu_moi_nhat')}) AS max_dt,
        (SELECT min(ngay)::text FROM ${fq('fact_ton_kho_moi_nhat')} WHERE ngay >= $1::date) AS min_ton,
        (SELECT max(ngay)::text FROM ${fq('fact_ton_kho_moi_nhat')}) AS max_ton,
        (SELECT max(ngay_xuat)::text FROM ${fq('fact_don_hang_moi_nhat')}) AS max_xuat,
        (SELECT max(ngay_thanh_cong)::text FROM ${fq('fact_don_hang_moi_nhat')}) AS max_tc,
        (SELECT max(ngay)::text FROM ${fq('fact_po_moi_nhat')}) AS max_po,
        (SELECT max(ngay)::text FROM ${fq('fact_don_hang_moi_nhat')}) AS max_don`,
      [syncRangeMin()]
    ),
    khoListPromise,
  ]);

  const pk = pkRes.rows.map((r) => r.v);
  const nhom = nhomRes.rows.map((r) => r.v);
  const rangeRow = rangeRes.rows[0];
  const rangeMin = syncRangeMin();

  {
    // Đến ngày = mốc sync mới nhất (DT | tồn | xuất | TC | PO), không chỉ max DT.
    const maxCandidates = [
      rangeRow?.max_dt,
      rangeRow?.max_ton,
      rangeRow?.max_xuat,
      rangeRow?.max_tc,
      rangeRow?.max_po,
    ].filter(Boolean);
    let dateMax = maxCandidates.length ? maxCandidates.reduce((a, b) => (a > b ? a : b)) : null;
    if (dateMax && dateMax > todayVn) dateMax = todayVn;
    // Bỏ ngày mới nạp dở để «Đầu tháng đến nay» không dính ngày thiếu số.
    const duDon = await duDonPromise;
    if (duDon && dateMax && duDon < dateMax) dateMax = duDon;

    // dateMin = ngày sớm nhất có ít nhất 1 trong 2 nguồn (DT hoặc tồn),
    // cho phép user nhìn lại các kỳ cũ dù tồn đang sync lại.
    const minCandidates = [rangeRow?.min_dt, rangeRow?.min_ton].filter(Boolean);
    let dateMin = minCandidates.length
      ? minCandidates.reduce((a, b) => (a < b ? a : b))
      : rangeMin;
    if (dateMin < rangeMin) dateMin = rangeMin;
    if (dateMax && dateMin > dateMax) dateMin = dateMax;

    const dataDays = daysInclusive(dateMin, dateMax || todayVn);

    return {
      kho: khoRes.rows.map((r) => r.v),
      phan_khuc: pk,
      phan_nhom: nhom,
      sync_from: dateMin,
      data_as_of: dateMax,
      date_bounds: dateMax
        ? { min: dateMin, max: dateMax }
        : { min: dateMin, max: todayVn },
      data_days: dataDays,
      axis_max: {
        dt: rangeRow?.max_dt || null,
        don: rangeRow?.max_don || null,
        ton: rangeRow?.max_ton || null,
        xuat: rangeRow?.max_xuat || null,
        thanh_cong: rangeRow?.max_tc || null,
      },
      data_as_of_chot: rangeRow?.max_don || rangeRow?.max_dt || null,
    };
  }
}

function asJsonObj(v) {
  if (v && typeof v === 'object' && !Array.isArray(v)) return v;
  if (typeof v === 'string') {
    try {
      const p = JSON.parse(v);
      return p && typeof p === 'object' && !Array.isArray(p) ? p : {};
    } catch {
      return {};
    }
  }
  return {};
}

function asJsonArr(v) {
  if (Array.isArray(v)) return v;
  if (typeof v === 'string') {
    try {
      const p = JSON.parse(v);
      return Array.isArray(p) ? p : [];
    } catch {
      return [];
    }
  }
  return [];
}

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const overviewCache = new Map();
const OVERVIEW_CACHE_MS = Math.max(0, Number(process.env.OVERVIEW_CACHE_MS ?? 600000));
const OVERVIEW_CACHE_DIR = path.join(__dirname, '..', '.cache', 'overview');
/** Tăng khi đổi định nghĩa KPI Overview — tránh trả JSON cache cũ trên đĩa. */
const OVERVIEW_CACHE_REV = '6';

function overviewCacheKey(q) {
  return [
    OVERVIEW_CACHE_REV + CODE_REV,
    currentProject(),
    q.from || '',
    q.to || '',
    q.kho || 'All',
    q.phan_khuc || '',
    q.phan_nhom || '',
    q.ma_cu_moi || '',
    q.spu || '',
  ].join('|');
}

function overviewDiskFile(key) {
  const name = crypto.createHash('sha1').update(key).digest('hex');
  return path.join(OVERVIEW_CACHE_DIR, `${name}.json`);
}

async function readOverviewDisk(key) {
  try {
    const j = JSON.parse(await fs.promises.readFile(overviewDiskFile(key), 'utf8'));
    if (j && j.value && j.at) return { at: Number(j.at), value: j.value };
  } catch { /* chưa có bản lưu */ }
  return null;
}

function writeOverviewDisk(key, at, value) {
  const file = overviewDiskFile(key);
  fs.promises
    .mkdir(OVERVIEW_CACHE_DIR, { recursive: true })
    .then(() => fs.promises.writeFile(file, JSON.stringify({ at, value })))
    .catch((e) => console.warn('[overview] cache write:', e.message));
}

function stampOverview(entry) {
  return { ...entry.value, _cached_at: entry.at };
}

/**
 * Mục tiêu doanh thu đơn mới (DT chốt) theo tháng của Global. Số nằm ở biến MUC_TIEU_GLOBAL trong be/.env (repo công khai nên không ghi vào code):
 *   MUC_TIEU_GLOBAL=2026-12:thai=3000000000,nhat=2000000000|2027-01:thai=…,nhat=…
 */
function docMucTieu(thang) {
  const dong = String(ENV.MUC_TIEU_GLOBAL || '').split('|').map((s) => s.trim()).find((s) => s.startsWith(`${thang}:`));
  if (!dong) return null;
  const mt = {};
  for (const p of dong.slice(thang.length + 1).split(',')) {
    const [k, v] = p.split('=');
    if (Number(v) > 0) mt[k.trim()] = Number(v);
  }
  return Object.keys(mt).length ? mt : null;
}

/** DT chốt cộng dồn từ mùng 1 đến ngày cuối bộ lọc, so với mục tiêu cả tháng đó. Chỉ theo bộ lọc Kho. */
async function mucTieuGlobal(q) {
  try {
    const r = parseRange(q);
    const den = (await overviewResolveChotCap(r.from, r.to)).to;
    const thang = den.slice(0, 7);
    const mt = docMucTieu(thang);
    if (!mt) return { thang, muc_tieu: null };
    const kho = q.kho && q.kho !== 'All' ? String(q.kho) : '';
    const theo = Object.fromEntries(Object.entries(mt).filter(([k]) => !kho || (k === 'thai' ? /THÁI/i : /NHẬT/i).test(kho)));
    const muc_tieu = Object.values(theo).reduce((a, b) => a + b, 0);
    if (!muc_tieu) return { thang, muc_tieu: null };
    const { sql, params } = sqlOverviewDtChotFactAgg({ kho: q.kho }, [`${thang}-01`, den]);
    const dt = Number((await dbQuery(sql, params)).rows[0]?.dt) || 0;
    return { thang, tu: `${thang}-01`, den, muc_tieu, theo, dt, ty_le: dt / muc_tieu };
  } catch (e) {
    console.warn('[overview] mục tiêu:', e.message);
    return null;
  }
}

function refreshOverview(key, q) {
  const cur = overviewCache.get(key) || {};
  if (cur.inflight) return cur.inflight;
  const inflight = (async () => {
    try {
      const mucTieuP = currentProject() === 'global' ? mucTieuGlobal(q) : null; // tự bắt lỗi, trả null
      const value = await overviewImpl(q);
      if (mucTieuP) value.muc_tieu = await mucTieuP;
      const at = Date.now();
      const next = { at, value };
      overviewCache.set(key, next);
      writeOverviewDisk(key, at, value);
      return value;
    } catch (e) {
      const kept = overviewCache.get(key);
      if (kept) delete kept.inflight;
      else overviewCache.delete(key);
      console.error('[overview] FAILED with filters:', {
        schema: currentSchema(),
        from: q.from, to: q.to,
        kho: q.kho, phan_khuc: q.phan_khuc, phan_nhom: q.phan_nhom,
        ma_cu_moi: q.ma_cu_moi, spu: q.spu,
      });
      console.error('[overview] error:', e.message);
      throw e;
    }
  })();
  overviewCache.set(key, { ...cur, inflight });
  return inflight;
}

async function overview(q) {
  const key = overviewCacheKey(q);
  let hit = overviewCache.get(key);
  if (!hit?.value) {
    const disk = await readOverviewDisk(key);
    hit = overviewCache.get(key);
    if (!hit?.value && disk) {
      hit = { ...(hit || {}), at: disk.at, value: disk.value };
      overviewCache.set(key, hit);
    }
  }
  if (hit?.value) {
    if (Date.now() - hit.at < OVERVIEW_CACHE_MS) return stampOverview(hit);
    // Quá hạn: phải chờ số mới. Trả bản cũ ở đây thì api-cache lưu nhầm bản cũ thêm 10 phút (nó đã tự trả bản cũ cho người xem trong lúc chờ).
    try {
      await refreshOverview(key, q);
    } catch {
      return stampOverview(hit); // lỗi đã log trong refreshOverview
    }
    return stampOverview(overviewCache.get(key));
  }
  const value = await refreshOverview(key, q);
  const saved = overviewCache.get(key);
  return saved?.value ? stampOverview(saved) : value;
}
/** Cho câu truy vấn chạy trước, chỗ dùng mới await; lỗi vẫn báo ở chỗ await. */
function chayTruoc(p) {
  p.catch(() => {});
  return p;
}

async function overviewQueryParallel(fns) {
  // Chạy nhiều query độc lập cùng lúc hơn (mặc định 16: đủ cho cả lượt của Tổng quan, không để câu lẻ phải đợi lượt sau). Bộ giới hạn DB_MAX_CONCURRENT
  // vẫn chặn quá tải, nên width cao chỉ rút ngắn chờ cho 1 request, không làm sập pool.
  const width = Math.max(2, Math.min(16, Number(ENV.OVERVIEW_PARALLEL || 16)));
  const out = [];
  for (let i = 0; i < fns.length; i += width) {
    out.push(...(await Promise.all(fns.slice(i, i + width).map((fn) => fn()))));
  }
  return out;
}

/** Overview khi chỉ chip 1 SPU — bỏ rollup toàn công ty (vài giây thay vì phút). */
async function overviewImplSpuOnly(q, ctx) {
  const {
    from,
    to,
    prevFrom,
    prevTo,
    periodDays,
    trendCompareLabel,
    tonAsOf,
    tonAsOfPrev,
    tonCompareMode,
    coverage,
  } = ctx;
  const sk = String(q.spu).trim().toUpperCase();
  let khoF = '';
  let khoT = sqlTonKhoScope('t');
  let khoO = '';
  const bind = (p) => {
    const skPh = pushParams(p, sk);
    if (q.kho && q.kho !== 'All') {
      const k = pushKho(p, q.kho);
      khoF = ` AND f.kho = ${k}`;
      khoT += ` AND t.kho = ${k}`;
      khoO = ` AND o.kho = ${k}`;
    }
    return skPh;
  };

  const pKpi = [];
  bind(pKpi);
  const pKFrom = pushParams(pKpi, from);
  const pKTo = pushParams(pKpi, to);
  const pKPrevFrom = pushParams(pKpi, prevFrom);
  const pKPrevTo = pushParams(pKpi, prevTo);

  const pDaily = [];
  bind(pDaily);
  const pDFrom = pushParams(pDaily, prevFrom);
  const pDTo = pushParams(pDaily, to);

  const pTon = [];
  bind(pTon);
  const pTonCur = pushParams(pTon, tonAsOf);
  const pTonPrev = tonAsOfPrev ? pushParams(pTon, tonAsOfPrev) : null;

  const pDon = [];
  bind(pDon);
  const pDonFrom = pushParams(pDon, prevFrom);
  const pDonTo = pushParams(pDon, to);

  const pOrd = [];
  bind(pOrd);
  // Có lọc kho thì $2 là kho, nên phải giữ đúng số thứ tự của từng ngày.
  const pOFrom = pushParams(pOrd, from);
  const pOTo = pushParams(pOrd, to);
  const pOPrevFrom = pushParams(pOrd, prevFrom);
  const pOPrevTo = pushParams(pOrd, prevTo);

  const [
    dimRes,
    kpiFactRes,
    dailyRes,
    tonRes,
    donDailyRes,
    ordRes,
    byKhoRes,
    poRes,
    tcRes,
  ] = await overviewQueryParallel([
    () =>
      dbQuery(
        `SELECT d.* FROM ${sqlDimPkGlobal(tonAsOf || to)} d WHERE d.spu_key = $1 LIMIT 1`,
        [sk]
      ),
    () =>
      dbQuery(
        `
      SELECT
        coalesce(sum(f.order_revenue_vnd) FILTER (
          WHERE f.ngay BETWEEN ${pKFrom}::date AND ${pKTo}::date AND ${sqlOverviewDtChotPred('d')}
        ), 0)::float AS dt,
        coalesce(sum(f.order_revenue_vnd) FILTER (
          WHERE f.ngay BETWEEN ${pKPrevFrom}::date AND ${pKPrevTo}::date AND ${sqlOverviewDtChotPred('d')}
        ), 0)::float AS dt_prev,
        coalesce(sum(f.order_revenue_vnd) FILTER (
          WHERE f.ngay BETWEEN ${pKFrom}::date AND ${pKTo}::date AND d.phan_khuc = 'Mã trung gian'
        ), 0)::float AS dt_tg,
        coalesce(sum(f.order_revenue_vnd) FILTER (
          WHERE f.ngay BETWEEN ${pKPrevFrom}::date AND ${pKPrevTo}::date AND d.phan_khuc = 'Mã trung gian'
        ), 0)::float AS dt_tg_prev
      FROM ${sqlNguonDtTheoMa()} f
      JOIN ${fq('dim_spu')} d ON d.spu_key = f.spu_key
      WHERE f.spu_key = $1 ${khoF}`,
        pKpi
      ),
    () =>
      dbQuery(
        `
      SELECT f.ngay::text AS ngay,
             coalesce(sum(f.order_revenue_vnd), 0)::float AS dt,
             coalesce(sum(f.don_chot), 0)::float AS don,
             coalesce(sum(f.so_luong), 0)::float AS sl,
             coalesce(sum(f.order_revenue_vnd) FILTER (WHERE d.phan_khuc = 'Mã trung gian'), 0)::float AS dt_tg
      FROM ${sqlNguonDtTheoMa([pDFrom, pDTo], q)} f
      JOIN ${fq('dim_spu')} d ON d.spu_key = f.spu_key
      WHERE f.spu_key = $1 AND f.ngay BETWEEN ${pDFrom}::date AND ${pDTo}::date ${khoF}
        AND ${notDichVuDtPred('d')}
      GROUP BY f.ngay ORDER BY f.ngay`,
        pDaily
      ),
    () => {
      const tonNgaySql = pTonPrev
        ? `AND t.ngay IN (${pTonCur}::date, ${pTonPrev}::date)`
        : `AND t.ngay = ${pTonCur}::date`;
      const tonPrevCols = pTonPrev
        ? `coalesce(sum(t.inventory_qty) FILTER (WHERE t.ngay = ${pTonPrev}::date), 0)::float AS sl_ton_prev,
        coalesce(sum(t.inventory_value) FILTER (WHERE t.ngay = ${pTonPrev}::date), 0)::float AS gt_ton_prev`
        : `0::float AS sl_ton_prev, 0::float AS gt_ton_prev`;
      return dbQuery(
        `
      SELECT
        coalesce(sum(t.inventory_qty) FILTER (WHERE t.ngay = ${pTonCur}::date), 0)::float AS sl_ton,
        coalesce(sum(t.inventory_value) FILTER (WHERE t.ngay = ${pTonCur}::date), 0)::float AS gt_ton,
        ${tonPrevCols}
      FROM ${fq('fact_ton_kho_moi_nhat')} t
      JOIN ${fq('dim_spu')} d ON d.spu_key = t.spu_key
      WHERE t.spu_key = $1
        ${tonNgaySql} ${khoT}
        ${sqlTonKhoDimIn('d', 't', { q, excludeHangMoi: false, requireInventoryQty: true })}`,
        pTon
      );
    },
    () =>
      dbQuery(
        `
      SELECT o.ngay::text AS ngay,
             count(DISTINCT o.order_id) FILTER (WHERE o.dem_don)::int AS don,
             coalesce(sum(ct.so_luong) FILTER (WHERE o.trang_thai_ten NOT IN ${SQL_EXCL_HUY_HOAN}), 0)::float AS sl
      FROM ${fq('fact_don_hang_moi_nhat')} o
      INNER JOIN ${fq('fact_don_hang_ct_moi_nhat')} ct ON ct.order_id = o.order_id AND ct.spu_key = $1
      WHERE o.ngay BETWEEN ${pDonFrom}::date AND ${pDonTo}::date ${khoO}
      GROUP BY o.ngay ORDER BY o.ngay`,
        pDon
      ),
    () => {
      const scopeOrd = sqlOverviewOrderScope(q, pOrd);
      return dbQuery(
        `
      SELECT
        coalesce(sum((${tienXuat(sqlOrderDtClean('o'))})) FILTER (
          WHERE o.ngay_xuat IS NOT NULL AND o.ngay_xuat BETWEEN ${pOFrom}::date AND ${pOTo}::date
        ), 0)::float AS dt_xuat,
        coalesce(sum((${tienXuat(sqlOrderDtClean('o'))})) FILTER (
          WHERE o.ngay_xuat IS NOT NULL AND o.ngay_xuat BETWEEN ${pOPrevFrom}::date AND ${pOPrevTo}::date
        ), 0)::float AS dt_xuat_prev,
        coalesce(sum((${tienTc(sqlOrderDtClean('o'))})) FILTER (
          WHERE ${sqlTcPred('o', pOFrom, pOTo)}
        ), 0)::float AS dt_tc,
        coalesce(sum((${tienTc(sqlOrderDtClean('o'))})) FILTER (
          WHERE ${sqlTcPred('o', pOPrevFrom, pOPrevTo)}
        ), 0)::float AS dt_tc_prev
      FROM ${fq('fact_don_hang_moi_nhat')} o
      ${sqlJoinOrderDtClean('o')}
      WHERE (
          (o.ngay_xuat IS NOT NULL AND o.ngay_xuat BETWEEN ${pOPrevFrom}::date AND ${pOTo}::date)
          OR (o.ngay_thanh_cong BETWEEN ${pOPrevFrom}::date AND ${pOTo}::date)
        )
        ${khoO}${scopeOrd}`,
        pOrd
      );
    },
    () =>
      dbQuery(
        `
      SELECT f.kho, sum(f.order_revenue_vnd)::float AS dt
      FROM ${sqlNguonDtTheoMa([pKFrom, pKTo], q)} f
      JOIN ${fq('dim_spu')} d ON d.spu_key = f.spu_key
      WHERE f.spu_key = $1 AND f.ngay BETWEEN ${pKFrom}::date AND ${pKTo}::date ${khoF}
        AND ${notDichVuDtPred('d')}
      GROUP BY f.kho ORDER BY dt DESC`,
        pKpi
      ),
    () =>
      dbQuery(
        `
      SELECT coalesce(sum(po.so_luong_con_thieu), 0)::float AS dang_ve,
             coalesce(sum(po.so_luong_con_thieu) FILTER (WHERE po.han_giao < CURRENT_DATE), 0)::float AS qua_han
      FROM ${fq('fact_po_moi_nhat')} po
      WHERE po.spu_key = $1 AND coalesce(po.so_luong_con_thieu, 0) > 0`,
        [sk]
      ),
    () => {
      const pTc = [];
      const skPh = pushParams(pTc, sk);
      const tcFrom = pushParams(pTc, from);
      const tcTo = pushParams(pTc, to);
      let khoTc = '';
      if (q.kho && q.kho !== 'All') khoTc = ` AND o.kho = ${pushKho(pTc, q.kho)}`;
      return dbQuery(
        `
      SELECT coalesce(sum(${tienTc(sqlOrderDtClean('o'))}), 0)::float AS dt, count(*) FILTER (WHERE ${sqlDemTc('o')})::int AS don
      FROM ${fq('fact_don_hang_moi_nhat')} o
      ${sqlJoinOrderDtClean('o')}
      WHERE ${sqlTcPred('o', tcFrom, tcTo)} ${khoTc}
        AND EXISTS (
          SELECT 1 FROM ${fq('fact_don_hang_ct_moi_nhat')} ct
          WHERE ct.order_id = o.order_id AND ct.spu_key = ${skPh}
        )`,
        pTc
      );
    },
  ]);

  const dim = dimRes.rows[0];
  if (!dim) {
    return {
      from,
      to,
      coverage,
      ton_as_of: tonAsOf,
      ton_as_of_prev: tonAsOfPrev,
      ton_compare_mode: tonCompareMode,
      kpi: { dt: 0, so_spu: 0 },
      trend: {
        label: trendCompareLabel || `vs ${periodDays} ngày trước`,
        period_days: periodDays,
      },
      spuMeta: { so_spu: 0, byPk: [], bo: [] },
      byKho: [],
      byMa: [],
      daily: [],
      pkLuongBan: [],
    };
  }

  const kf = kpiFactRes.rows[0] || {};
  const ton = tonRes.rows[0] || {};
  const ord = ordRes.rows[0] || {};
  const po = poRes.rows[0] || {};
  const tc = tcRes.rows[0] || {};
  const dailyExt = dailyRes.rows;
  const dailyDonSp = donDailyRes.rows;
  const daily = dailyExt.filter((r) => r.ngay >= from && r.ngay <= to).map((r) => ({ ngay: r.ngay, dt: r.dt }));

  const sumDonSp = (fromD, toD) =>
    dailyDonSp.reduce(
      (acc, r) => {
        if (r.ngay >= fromD && r.ngay <= toD) {
          acc.don += Number(r.don) || 0;
          acc.sl += Number(r.sl) || 0;
        }
        return acc;
      },
      { don: 0, sl: 0 }
    );
  const donCur = sumDonSp(from, to);
  const donPrev = sumDonSp(prevFrom, prevTo);
  const dt = Number(kf.dt) || 0;
  const dtPrev = Number(kf.dt_prev) || 0;
  const tbDon = donCur.don ? dt / donCur.don : null;
  const tbDonPrev = donPrev.don ? dtPrev / donPrev.don : null;
  const dtTg = Number(kf.dt_tg) || 0;
  const dtTgPrev = Number(kf.dt_tg_prev) || 0;
  const isProd =
    String(dim.loai_ma || 'Sản phẩm') === 'Sản phẩm' &&
    !['Mã trung gian', 'Dịch vụ/Đặt hàng'].includes(String(dim.phan_khuc || ''));

  const phanKhuc = (dim.phan_khuc && String(dim.phan_khuc).trim()) || '(trống)';
  const tinhVaoTong = !['Mã trung gian', 'Dịch vụ/Đặt hàng'].includes(String(dim.phan_khuc || ''));
  const byPkRow = {
    phan_khuc: phanKhuc,
    so_ma: 1,
    tinh_vao_tong: tinhVaoTong,
    sl_ban: donCur.sl,
    sl_ton: Number(ton.sl_ton) || 0,
    sl_dat: 0,
    dt: phanKhuc === '(trống)' ? 0 : dt,
    gt_ton: Number(ton.gt_ton) || 0,
  };
  const pkLuongBanRows = overviewPkLuongBanFromByPk([byPkRow]);

  function pctDelta(cur, prior) {
    const a = Number(cur) || 0;
    const b = Number(prior) || 0;
    if (b > 0) return (a - b) / b;
    if (a > 0) return 1;
    return null;
  }
  function shiftYmd(ymd, n) {
    const d = new Date(`${ymd}T12:00:00+07:00`);
    d.setDate(d.getDate() + n);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }
  function sparkSeries(key, rows = dailyExt) {
    const byDay = new Map(rows.map((r) => [r.ngay, Number(r[key]) || 0]));
    const spark = [];
    for (let day = from; day <= to; day = shiftYmd(day, 1)) spark.push(byDay.get(day) || 0);
    return spark;
  }
  const donByDay = new Map(dailyDonSp.map((r) => [r.ngay, Number(r.don) || 0]));
  const benchmark = daily.length ? daily.reduce((s, r) => s + r.dt, 0) / daily.length : 0;
  const trend = {
    so_spu: { pct: null, delta: 0, recent: isProd ? 1 : 0, prior: 0, spark: [] },
    dt: { pct: pctDelta(dt, dtPrev), spark: sparkSeries('dt') },
    dt_xuat: { pct: pctDelta(ord.dt_xuat, ord.dt_xuat_prev), spark: [] },
    dt_tc: { pct: pctDelta(ord.dt_tc, ord.dt_tc_prev), spark: [] },
    don: { pct: pctDelta(donCur.don, donPrev.don), spark: sparkSeries('don', dailyDonSp) },
    sl: { pct: pctDelta(donCur.sl, donPrev.sl), spark: sparkSeries('sl', dailyDonSp) },
    tb_don: {
      pct: pctDelta(tbDon, tbDonPrev),
      spark: dailyExt
        .filter((r) => r.ngay >= from && r.ngay <= to)
        .map((r) => {
          const d = donByDay.get(r.ngay) || 0;
          return d ? (Number(r.dt) || 0) / d : 0;
        }),
    },
    dt_trung_gian: { pct: pctDelta(dtTg, dtTgPrev), spark: sparkSeries('dt_tg') },
    sl_ton: {
      pct: tonAsOfPrev ? pctDelta(ton.sl_ton, ton.sl_ton_prev) : null,
      spark: [],
      ton_as_of: tonAsOf,
      ton_as_of_prev: tonAsOfPrev,
    },
    gt_ton: {
      pct: tonAsOfPrev ? pctDelta(ton.gt_ton, ton.gt_ton_prev) : null,
      spark: [],
      ton_as_of: tonAsOf,
      ton_as_of_prev: tonAsOfPrev,
    },
    label: trendCompareLabel || `vs ${periodDays} ngày trước`,
    period_days: periodDays,
    prior_from: prevFrom,
    prior_to: prevTo,
  };

  return {
    from,
    to,
    coverage,
    ton_as_of: tonAsOf,
    ton_as_of_prev: tonAsOfPrev,
    ton_compare_mode: tonCompareMode,
    kpi: {
      dt,
      dt_prev: dtPrev,
      don: donCur.don,
      sl: donCur.sl,
      dt_xuat: Number(ord.dt_xuat) || 0,
      dt_tc: Number(ord.dt_tc) || 0,
      so_spu: isProd ? 1 : 0,
      tb_don: tbDon,
      benchmark,
      dt_trung_gian: dtTg,
      hang_dang_ve: Number(po.dang_ve) || 0,
      sl_qua_han: Number(po.qua_han) || 0,
      dt_thanh_cong: Number(tc.dt) || 0,
      don_thanh_cong: tc.don || 0,
      ty_le_thanh_cong: dt ? (Number(tc.dt) || 0) / dt : null,
      sl_ton: Number(ton.sl_ton) || 0,
      gt_ton: Number(ton.gt_ton) || 0,
    },
    trend,
    spuMeta: {
      tong_dim: 1,
      so_spu: isProd ? 1 : 0,
      bo_trung_gian: dim.phan_khuc === 'Mã trung gian' ? 1 : 0,
      bo_dich_vu: dim.phan_khuc === 'Dịch vụ/Đặt hàng' ? 1 : 0,
      so_spu_co_ban: dt > 0 ? 1 : 0,
      byPk: [byPkRow],
      bo: [],
      bo_thu_cong: 0,
      cong_thuc: '1 mã (chip SPU)',
    },
    byKho: byKhoRes.rows,
    byMa: dim.ma_cu_moi ? [{ ma_cu_moi: dim.ma_cu_moi, dt }] : [],
    daily,
    pkLuongBan: pkLuongBanRows,
  };
}

/** Ngày chốt tồn: trong kỳ → mới nhất ≤ cuối kỳ; kỳ hiện tại có thể fallback snapshot mới nhất DB. Kỳ trước không fallback để % cùng kỳ có nghĩa. */
async function overviewResolveTonAsOf(from, to, fallbackYmd, opts = {}) {
  const allowGlobalLatest = opts.allowGlobalLatest !== false;
  const inRange = (
    await dbQuery(
      `SELECT max(ngay)::text AS d FROM ${fq('fact_ton_kho_moi_nhat')}
       WHERE ngay BETWEEN $1::date AND $2::date`,
      [from, to]
    )
  ).rows[0]?.d;
  if (inRange) return inRange;
  const leTo = (
    await dbQuery(
      `SELECT max(ngay)::text AS d FROM ${fq('fact_ton_kho_moi_nhat')}
       WHERE ngay <= $2::date`,
      [from, to]
    )
  ).rows[0]?.d;
  if (leTo) return leTo;
  if (allowGlobalLatest) {
    const latest = (
      await dbQuery(`SELECT max(ngay)::text AS d FROM ${fq('fact_ton_kho_moi_nhat')}`)
    ).rows[0]?.d;
    if (latest) return latest;
  }
  return fallbackYmd;
}

/** Chốt tồn hiện tại + mốc so sánh: kỳ trước (≤ prevTo), hoặc snapshot đầu kỳ trong filter nếu chưa có tồn kỳ trước. */
async function overviewResolveTonCompare(from, to, prevFrom, prevTo) {
  const [tonAsOf, tonAsOfPrevFirst] = await Promise.all([
    overviewResolveTonAsOf(from, to, to, { allowGlobalLatest: true }),
    overviewResolveTonAsOf(prevFrom, prevTo, null, { allowGlobalLatest: false }),
  ]);
  let tonAsOfPrev = tonAsOfPrevFirst;
  let tonCompareMode = tonAsOfPrev ? 'prior_period' : null;

  if (!tonAsOfPrev && tonAsOf) {
    const span = (
      await dbQuery(
        `SELECT min(ngay)::text AS mn, max(ngay)::text AS mx
         FROM ${fq('fact_ton_kho_moi_nhat')}
         WHERE ngay BETWEEN $1::date AND $2::date`,
        [from, to]
      )
    ).rows[0];
    if (span?.mn && span?.mx && span.mn !== span.mx) {
      tonAsOfPrev = span.mn;
      tonCompareMode = 'in_period';
    } else {
      const before = (
        await dbQuery(
          `SELECT max(ngay)::text AS d FROM ${fq('fact_ton_kho_moi_nhat')}
           WHERE ngay < $1::date`,
          [from]
        )
      ).rows[0]?.d;
      if (before && before !== tonAsOf) {
        tonAsOfPrev = before;
        tonCompareMode = 'prior_period';
      }
    }
  }

  return { tonAsOf, tonAsOfPrev: tonAsOfPrev || null, tonCompareMode };
}

/** KPI đơn/DT chốt — không tính ngày chưa có đơn trên DB (tồn có thể mới hơn). */
async function overviewResolveChotCap(requestedFrom, requestedTo) {
  const r = await dbQuery(`SELECT max(ngay)::text AS max_ngay FROM ${fq('fact_don_hang_moi_nhat')}`);
  const donAsOf = r.rows[0]?.max_ngay || null;
  if (!donAsOf || requestedTo <= donAsOf) {
    return {
      from: requestedFrom,
      to: requestedTo,
      requestedTo,
      donAsOf,
      partial: false,
    };
  }
  return {
    from: requestedFrom,
    to: donAsOf,
    requestedTo,
    donAsOf,
    partial: true,
  };
}

/**
 * Global: DT mã trung gian LÚC CHỐT (kể cả dòng sau đó đã đổi sang mã thật) từ global.fact_ma_trung_gian.
 * Trả null nếu không phải Global hoặc bảng chưa có → giữ cách tính cũ.
 */
async function maTrungGianLucChot(from, to, kho) {
  if (currentSchema() !== 'global') return null;
  try {
    const ok = await dbQuery(`SELECT to_regclass('${currentSchema()}.fact_ma_trung_gian') IS NOT NULL AS ok`);
    if (!ok.rows[0]?.ok) return null;
    const params = [from, to];
    let khoW = '';
    if (kho && kho !== 'All') khoW = ` AND o.kho = ${pushKho(params, kho)}`;
    const base = `
      FROM ${fq('fact_ma_trung_gian')} t
      JOIN ${fq('fact_don_hang_moi_nhat')} o ON o.order_id = t.order_id
      WHERE t.ngay BETWEEN $1::date AND $2::date ${khoW}`;
    const [tong, doi] = await Promise.all([
      dbQuery(
        `SELECT coalesce(sum(t.gia_tri),0)::float AS tong,
                count(DISTINCT t.order_id)::int AS don,
                coalesce(sum(t.gia_tri) FILTER (WHERE t.da_doi = 0),0)::float AS con,
                count(DISTINCT t.order_id) FILTER (WHERE t.da_doi = 0)::int AS don_con,
                coalesce(sum(t.gia_tri) FILTER (WHERE t.da_doi = 1),0)::float AS da_doi,
                count(DISTINCT t.order_id) FILTER (WHERE t.da_doi = 1)::int AS don_doi
         ${base}`,
        params
      ),
      dbQuery(
        `SELECT coalesce(nullif(btrim(t.doi_sang),''),'(xóa, không thay mã)') AS ten,
                count(DISTINCT t.order_id)::int AS don,
                coalesce(sum(t.gia_tri),0)::float AS tien
         ${base} AND t.da_doi = 1
         GROUP BY 1 ORDER BY tien DESC`,
        params
      ),
    ]);
    const r = tong.rows[0] || {};
    return {
      tong: Number(r.tong) || 0,
      don: r.don || 0,
      con: Number(r.con) || 0,
      don_con: r.don_con || 0,
      da_doi: Number(r.da_doi) || 0,
      don_doi: r.don_doi || 0,
      doi_sang: doi.rows,
    };
  } catch (e) {
    console.warn('maTrungGianLucChot:', e?.message || e);
    return null;
  }
}

async function overviewImpl(q) {
  const parsed = parseRange(q);
  const cap = await overviewResolveChotCap(parsed.from, parsed.to);
  const from = cap.from;
  const to = cap.to;
  const coverage = {
    filter_to: cap.requestedTo,
    kpi_to: cap.to,
    don_as_of: cap.donAsOf,
    kpi_partial: cap.partial,
  };
  const {
    prevFrom,
    prevTo,
    days: periodDays,
    label: trendCompareLabel,
  } = overviewTrendPriorRange(from, to);
  console.log('[overview] filters:', {
    schema: currentSchema(),
    from, to,
    kho: q.kho, phan_khuc: q.phan_khuc, phan_nhom: q.phan_nhom,
    ma_cu_moi: q.ma_cu_moi, spu: q.spu,
  });

  const { tonAsOf, tonAsOfPrev, tonCompareMode } = await overviewResolveTonCompare(
    from,
    to,
    prevFrom,
    prevTo
  );

  if (currentSchema() === 'global' && q.phan_khuc && q.phan_khuc !== 'All') {
    const p = [];
    const muc = pushMuc(p, q.phan_khuc);
    const ma = await dbQuery(`SELECT d.spu_key FROM ${sqlDimPkGlobal(tonAsOf || to)} d WHERE d.phan_khuc = ${muc}`, p);
    q = { ...q, _pk_spu: ma.rows.map((r) => r.spu_key) };
  }

  if (isOverviewSpuOnly(q)) {
    return overviewImplSpuOnly(q, {
      from,
      to,
      coverage,
      prevFrom,
      prevTo,
      periodDays,
      trendCompareLabel,
      tonAsOf,
      tonAsOfPrev,
      tonCompareMode,
    });
  }

  {
    const p = [from, to];
    const ff = factFilters(q, p, 'f');
    const dimKpi = ensureDimJoin(ff);

    // KPI DT chốt: Global = fact_doanh_thu (Pancake). VN = đơn Sapo (không cộng line fact — dễ ~19B).
    // Có lọc SPU/PK/nhóm/mã: fact_doanh_thu cả hai thị trường.
    const hasSpuFilter = overviewHasDimDtFilter(q);

    // Tổng SPU = mã active TRONG KỲ (bán hoặc còn tồn cuối kỳ), bỏ TG/DV + thủ công.
    const spuP = [];
    const spuDim = dimWhere(q, spuP, 'd');
    // Placeholders cho list bỏ thủ công — tạo 1 lần, dùng lại trong các query (cùng mảng spuP)
    const boKeys = SPU_BO_THU_CONG.map((k) => k.toUpperCase());
    const boIn = sqlInList(spuP, boKeys); // vd $1,$2
    const notBo = boIn ? `AND upper(d.spu_key) NOT IN (${boIn})` : '';
    const isBo = boIn ? `upper(d.spu_key) IN (${boIn})` : 'false';
    const orBo = boIn ? `OR ${isBo}` : '';
    const isSanPham = `coalesce(d.loai_ma,'Sản phẩm') = 'Sản phẩm'`;

    // Params riêng cho spuBo — không push thêm vào spuP (tránh lệch $n khi Promise.all).
    const spuPBo = spuP.slice();
    const pFromBo = pushParams(spuPBo, from);
    const pToBo = pushParams(spuPBo, to);
    let banKho = '';
    if (q.kho && q.kho !== 'All') {
      banKho = `AND f.kho = ${pushKho(spuPBo, q.kho)}`;
    }

    const pMa = [from, to];
    const ffMa = factFilters(q, pMa, 'f', 'dx');
    const dimMa = ensureDimJoin(ffMa, 'f', 'dx');
    const pDailyExt = [prevFrom, to];
    const ffDailyExt = factFilters(q, pDailyExt, 'f');
    const dimDailyExt = ensureDimJoin(ffDailyExt);
    const pTg = [from, to];
    const ffTg = factFilters(q, pTg, 'f', 'dx');
    const pPrev = [prevFrom, prevTo];
    const ffPrev = factFilters(q, pPrev, 'f');
    const dimPrev = ensureDimJoin(ffPrev);
    const pTgPrev = [prevFrom, prevTo];
    const ffTgPrev = factFilters(q, pTgPrev, 'f', 'dx');
    const spuPPrev = [];
    const spuDimPrev = dimWhere(q, spuPPrev, 'd');
    const boKeysPrev = SPU_BO_THU_CONG.map((k) => k.toUpperCase());
    const boInPrev = sqlInList(spuPPrev, boKeysPrev);
    const notBoPrev = boInPrev ? `AND upper(d.spu_key) NOT IN (${boInPrev})` : '';
    const pPo = [];
    const ffPo = factFilters(q, pPo, 'po', 'd', { skipKho: true });
    const pTc = [from, to];
    let khoTc = '';
    if (q.kho && q.kho !== 'All') khoTc = ` AND o.kho = ${pushKho(pTc, q.kho)}`;

    const querySpuByPk = () => {
      const pPk = spuP.slice();
      const pPkFrom = pushParams(pPk, from);
      const pPkTo = pushParams(pPk, to);
      const pPkTon = pushParams(pPk, tonAsOf);
      const pPkMoc = pushParams(pPk, tonAsOf || to);
      let pkKhoSale = '';
      let pkKhoOrd = '';
      let pkKhoTon = sqlTonKhoScope('t');
      if (q.kho && q.kho !== 'All') {
        const pkK = pushKho(pPk, q.kho);
        pkKhoSale = ` AND f.kho = ${pkK}`;
        pkKhoTon += ` AND t.kho = ${pkK}`;
        pkKhoOrd = ` AND o.kho = ${pkK}`;
      }
      return dbQuery(
        `
        WITH ${sqlSpuActiveCte(pPk, from, to, q.kho, tonAsOf)},
        ${sqlDimPkTaiNgayCte(pPkMoc, tonAsOf || to)},
        spu_ok AS (
          SELECT d.spu_key, coalesce(nullif(btrim(d.phan_khuc), ''), '(trống)') AS phan_khuc,
                 CASE
                   WHEN coalesce(d.phan_khuc,'') IN ('Mã trung gian','Dịch vụ/Đặt hàng') THEN false
                   ELSE true
                 END AS tinh_vao_tong
          FROM dpk d
          INNER JOIN spu_active sa ON sa.spu_key = d.spu_key
          WHERE 1=1 ${spuDim} ${notBo}
        ),
        dt_by_pk AS (
          SELECT coalesce(nullif(btrim(d.phan_khuc), ''), '(trống)') AS phan_khuc,
                 CASE
                   WHEN coalesce(d.phan_khuc,'') IN ('Mã trung gian','Dịch vụ/Đặt hàng') THEN false
                   ELSE true
                 END AS tinh_vao_tong,
                 coalesce(sum(f.order_revenue_vnd),0)::float AS dt
          FROM ${sqlNguonDtTheoMa([pPkFrom, pPkTo], q)} f
          LEFT JOIN dpk d ON d.spu_key = f.spu_key
          WHERE f.ngay BETWEEN ${pPkFrom}::date AND ${pPkTo}::date
            ${pkKhoSale}
            AND ${notDichVuDtPred('d')}
            ${spuDim}
          GROUP BY 1, 2
        ),
        -- Lượng bán: theo dòng đơn (như ô SL bán), bỏ hủy/hoàn, hộp, khăn lau, nước rửa, DV
        sl_by_pk AS (
          SELECT coalesce(nullif(btrim(d.phan_khuc), ''), '(trống)') AS phan_khuc,
                 CASE
                   WHEN coalesce(d.phan_khuc,'') IN ('Mã trung gian','Dịch vụ/Đặt hàng') THEN false
                   ELSE true
                 END AS tinh_vao_tong,
                 coalesce(sum(ct.so_luong) FILTER (WHERE ${sqlSlHangBanPred('ct', 'd')}),0)::float AS sl_ban
          FROM ${fq('fact_don_hang_moi_nhat')} o
          JOIN ${fq('fact_don_hang_ct_moi_nhat')} ct ON ct.order_id = o.order_id
          LEFT JOIN dpk d ON d.spu_key = ct.spu_key
          WHERE o.ngay BETWEEN ${pPkFrom}::date AND ${pPkTo}::date
            AND o.trang_thai_ten NOT IN ${SQL_EXCL_HUY_HOAN}
            ${pkKhoOrd}
            ${spuDim}
          GROUP BY 1, 2
        ),
        ton AS (
          SELECT t.spu_key,
                 coalesce(sum(t.inventory_qty),0)::float AS sl_ton,
                 coalesce(sum(t.inventory_value),0)::float AS gt_ton
          FROM ${fq('fact_ton_kho_moi_nhat')} t
          JOIN dpk d ON d.spu_key = t.spu_key
          WHERE t.ngay = ${pPkTon}::date ${pkKhoTon}
            ${sqlTonKhoDimIn('d', 't', { q, excludeHangMoi: false, requireInventoryQty: true })}
          GROUP BY t.spu_key
        ),
        po AS (
          SELECT po.spu_key,
                 coalesce(sum(po.so_luong_con_thieu),0)::float AS sl_dat
          FROM ${fq('fact_po_moi_nhat')} po
          WHERE coalesce(po.so_luong_con_thieu,0) > 0
          GROUP BY po.spu_key
        ),
        spu_agg AS (
          SELECT s.phan_khuc,
                 s.tinh_vao_tong,
                 count(*)::int AS so_ma,
                 coalesce(sum(t.sl_ton),0)::float AS sl_ton,
                 coalesce(sum(po.sl_dat),0)::float AS sl_dat,
                 coalesce(sum(t.gt_ton),0)::float AS gt_ton
          FROM spu_ok s
          LEFT JOIN ton t ON t.spu_key = s.spu_key
          LEFT JOIN po po ON po.spu_key = s.spu_key
          GROUP BY s.phan_khuc, s.tinh_vao_tong
        )
        SELECT coalesce(a.phan_khuc, d.phan_khuc) AS phan_khuc,
               coalesce(a.so_ma, 0)::int AS so_ma,
               coalesce(a.tinh_vao_tong, d.tinh_vao_tong) AS tinh_vao_tong,
               coalesce(sb.sl_ban, 0)::float AS sl_ban,
               coalesce(a.sl_ton, 0)::float AS sl_ton,
               coalesce(a.sl_dat, 0)::float AS sl_dat,
               CASE
                 WHEN coalesce(a.phan_khuc, d.phan_khuc) = '(trống)' THEN 0
                 ELSE coalesce(d.dt, 0)
               END::float AS dt,
               coalesce(a.gt_ton, 0)::float AS gt_ton
        FROM spu_agg a
        FULL OUTER JOIN dt_by_pk d ON d.phan_khuc = a.phan_khuc AND d.tinh_vao_tong = a.tinh_vao_tong
        LEFT JOIN sl_by_pk sb ON sb.phan_khuc = coalesce(a.phan_khuc, d.phan_khuc)
          AND sb.tinh_vao_tong = coalesce(a.tinh_vao_tong, d.tinh_vao_tong)
        ORDER BY tinh_vao_tong DESC, so_ma DESC`,
        pPk
      );
    };

    const pDailyDon = [prevFrom, to];
    let khoDailyDon = '';
    if (q.kho && q.kho !== 'All') khoDailyDon = ` AND o.kho = ${pushKho(pDailyDon, q.kho)}`;
    let ctJoinDailyDon = `LEFT JOIN ${fq('fact_don_hang_ct_moi_nhat')} ct ON ct.order_id = o.order_id`;
    if (q.spu && q.spu !== 'All') {
      const ps = pushParams(pDailyDon, q.spu);
      ctJoinDailyDon = `INNER JOIN ${fq('fact_don_hang_ct_moi_nhat')} ct ON ct.order_id = o.order_id AND ct.spu_key = ${ps}`;
    }
    async function tonKpiAtSnapshot(asOfYmd) {
      if (!asOfYmd) return null;
      const pSnap = [asOfYmd];
      let wTon = sqlTonKhoScope('t');
      if (q.kho && q.kho !== 'All') wTon += ` AND t.kho = ${pushKho(pSnap, q.kho)}`;
      wTon += dimWhere(q, pSnap, 'd');
      return (
        await dbQuery(
          `
        SELECT coalesce(sum(t.inventory_qty),0)::float AS sl,
               coalesce(sum(t.inventory_value),0)::float AS gt
        FROM ${fq('fact_ton_kho_moi_nhat')} t
        JOIN ${fq('dim_spu')} d ON d.spu_key = t.spu_key
        WHERE t.ngay = $1::date
          ${sqlTonKhoDimIn('d', 't', { q, excludeHangMoi: false, requireInventoryQty: true })}
          ${wTon}`,
          pSnap
        )
      ).rows[0];
    }
    const dailyDonP = dbQuery(
      `
      SELECT o.ngay::text AS ngay,
             count(DISTINCT o.order_id) FILTER (WHERE o.dem_don)::int AS don,
             coalesce(sum(ct.so_luong) FILTER (WHERE o.trang_thai_ten NOT IN ${SQL_EXCL_HUY_HOAN} AND ${sqlSlHangBanPred('ct', 'dsl')}),0)::float AS sl
      FROM ${fq('fact_don_hang_moi_nhat')} o
      ${ctJoinDailyDon}
      LEFT JOIN ${fq('dim_spu')} dsl ON dsl.spu_key = ct.spu_key
      WHERE o.ngay BETWEEN $1::date AND $2::date ${khoDailyDon}
        AND ${sqlDonKhongChiHop('o')}
      GROUP BY o.ngay
      ORDER BY o.ngay`,
      pDailyDon
    );
    const tonKpiP = tonKpiAtSnapshot(tonAsOf);
    const tonKpiPrevP = tonKpiAtSnapshot(tonAsOfPrev);

    let vnRollup = null;
    const chinhP = chayTruoc(overviewQueryParallel([
      () => {
        const pChot = [from, to];
        if (overviewDtChotKpiFromOrders(q)) {
          const pRoll = [from, to, prevFrom, prevTo];
          return dbQuery(sqlOverviewVnRollup(q, pRoll), pRoll).then((r) => {
            vnRollup = r.rows[0] || {};
            return { rows: [{ dt: Number(vnRollup.dt_cur) || 0 }] };
          });
        }
        const ffChot = factFilters(q, pChot, 'f');
        const dimChot = ensureDimJoin(ffChot);
        return dbQuery(
          `
          SELECT coalesce(sum(f.order_revenue_vnd),0)::float AS dt
          FROM ${sqlNguonDtTheoMa(['$1', '$2'], q)} f
          ${dimChot.join}
          WHERE f.ngay BETWEEN $1::date AND $2::date ${ffChot.where}
            ${overviewDtChotWhere(dimChot.dim)}`,
          pChot
        );
      },
      () => dbQuery(
        `
      WITH ${sqlSpuActiveCte(spuP, from, to, q.kho, tonAsOf)}
      SELECT
        count(*)::int AS tong_dim,
        count(*) FILTER (
          WHERE ${isSanPham}
            AND coalesce(d.phan_khuc,'') NOT IN ('Mã trung gian','Dịch vụ/Đặt hàng')
            ${notBo.replace(/^\s*AND/, 'AND')}
        )::int AS so_spu,
        count(*) FILTER (WHERE d.phan_khuc = 'Mã trung gian')::int AS bo_trung_gian,
        count(*) FILTER (WHERE d.phan_khuc = 'Dịch vụ/Đặt hàng')::int AS bo_dich_vu,
        count(*) FILTER (WHERE ${isBo})::int AS bo_thu_cong
      FROM ${fq('dim_spu')} d
      INNER JOIN spu_active sa ON sa.spu_key = d.spu_key
      WHERE 1=1 ${spuDim} ${notBo}`,
        spuP
      ),
      () => {
        const pBo = spuPBo.slice();
        const pTonBo = pushParams(pBo, tonAsOf);
        let tonKhoBo = sqlTonKhoScope('t');
        if (q.kho && q.kho !== 'All') tonKhoBo += ` AND t.kho = ${pushKho(pBo, q.kho)}`;
        return dbQuery(
          `
      WITH ${sqlSpuActiveCte(pBo, from, to, q.kho, tonAsOf)}
      SELECT d.spu_key, d.ten_san_pham, d.loai_ma, d.phan_khuc, d.chung_loai_pos,
             (${isBo}) AS bo_thu_cong,
             coalesce(ban.dt, 0)::float AS dt,
             coalesce(ton.sl_ton, 0)::float AS sl_ton,
             coalesce(ton.gt_ton, 0)::float AS gt_ton
      FROM ${fq('dim_spu')} d
      INNER JOIN spu_active sa ON sa.spu_key = d.spu_key
      LEFT JOIN (
        SELECT f.spu_key, sum(f.order_revenue_vnd)::float AS dt
        FROM ${fq('fact_doanh_thu_moi_nhat')} f
        WHERE f.ngay BETWEEN ${pFromBo}::date AND ${pToBo}::date ${banKho}
        GROUP BY f.spu_key
      ) ban ON ban.spu_key = d.spu_key
      LEFT JOIN (
        SELECT t.spu_key,
               sum(coalesce(t.inventory_qty,0))::float AS sl_ton,
               sum(coalesce(t.inventory_value,0))::float AS gt_ton
        FROM ${fq('fact_ton_kho_moi_nhat')} t
        WHERE t.ngay = ${pTonBo}::date ${tonKhoBo}
        GROUP BY t.spu_key
      ) ton ON ton.spu_key = d.spu_key
      WHERE (
          coalesce(d.phan_khuc,'') = 'Dịch vụ/Đặt hàng'
          OR coalesce(d.loai_ma,'Sản phẩm') IN ('Hộp/Phụ kiện','Khác/Dịch vụ')
          ${orBo}
        )
        -- Mã trung gian và xi vàng vẫn tính doanh thu nên không thuộc danh sách bỏ.
        AND coalesce(d.phan_khuc,'') <> 'Mã trung gian'
        AND NOT ${sqlGiuDtPred('d.spu_key', 'd.ten_san_pham')} ${spuDim}
      ORDER BY bo_thu_cong DESC, coalesce(ton.sl_ton,0) DESC, coalesce(ban.dt,0) DESC, d.phan_khuc, d.spu_key`,
          pBo
        );
      },
      () => dbQuery(
        `
      SELECT count(DISTINCT f.spu_key)::int AS so_spu_co_ban
      FROM ${fq('fact_doanh_thu_moi_nhat')} f
      ${ff.join}
      WHERE f.ngay BETWEEN $1::date AND $2::date ${ff.where}`,
        p
      ),
      () => {
        const pKho = [from, to];
        let khoOd = '';
        if (q.kho && q.kho !== 'All') khoOd = ` AND o.kho = ${pushKho(pKho, q.kho)}`;
        let ctJoinKho = `LEFT JOIN ${fq('fact_don_hang_ct_moi_nhat')} ct ON ct.order_id = o.order_id`;
        if (q.spu && q.spu !== 'All') {
          const ps = pushParams(pKho, q.spu);
          ctJoinKho = `INNER JOIN ${fq('fact_don_hang_ct_moi_nhat')} ct ON ct.order_id = o.order_id AND ct.spu_key = ${ps}`;
        }
        const ffKho = factFilters(q, pKho, 'f');
        const dimKho = ensureDimJoin(ffKho);
        // VN: cộng tiền đơn như ô DT chốt để tổng các kho = KPI. Có lọc theo mã → chia xuống dòng.
        const dtTheoKho = overviewDtChotKpiFromOrders(q)
          ? `
        SELECT o.kho, sum(${sqlOrderDtClean('o')})::float AS dt
        FROM ${fq('fact_don_hang_moi_nhat')} o
        ${sqlJoinOrderDtClean('o')}
        WHERE o.ngay BETWEEN $1::date AND $2::date ${khoOd}
          AND ${sqlDonKhongChiHop('o')}
        GROUP BY o.kho`
          : `
        SELECT f.kho, sum(f.order_revenue_vnd)::float AS dt
        FROM ${sqlNguonDtTheoMa(['$1', '$2'], q)} f
        ${dimKho.join}
        WHERE f.ngay BETWEEN $1::date AND $2::date ${ffKho.where}
          ${notDichVuDt(dimKho.dim)}
        GROUP BY f.kho`;
        return dbQuery(
          `
      WITH dt AS (${dtTheoKho}
      ),
      od AS (
        SELECT o.kho,
               count(DISTINCT o.order_id) FILTER (WHERE o.dem_don)::int AS don,
               coalesce(sum(ct.so_luong) FILTER (WHERE o.trang_thai_ten NOT IN ${SQL_EXCL_HUY_HOAN} AND ${sqlSlHangBanPred('ct', 'dsl')}),0)::float AS sl
        FROM ${fq('fact_don_hang_moi_nhat')} o
        ${ctJoinKho}
        LEFT JOIN ${fq('dim_spu')} dsl ON dsl.spu_key = ct.spu_key
        WHERE o.ngay BETWEEN $1::date AND $2::date
          ${khoOd}
          AND ${sqlDonKhongChiHop('o')}
        GROUP BY o.kho
      )
      SELECT coalesce(dt.kho, od.kho) AS kho,
             coalesce(dt.dt,0)::float AS dt,
             coalesce(od.don,0)::int AS don,
             coalesce(od.sl,0)::float AS sl,
             CASE WHEN coalesce(od.don,0)=0 THEN NULL
                  ELSE coalesce(dt.dt,0) / od.don END AS tb_don
      FROM dt
      FULL OUTER JOIN od ON od.kho = dt.kho
      ORDER BY dt DESC NULLS LAST`,
          pKho
        );
      },
      () => {
        if (overviewDtChotKpiFromOrders(q)) {
          return Promise.resolve({ rows: [] });
        }
        const maJoin =
          currentSchema() === 'vietnam'
            ? `LEFT JOIN (
          SELECT p.spu AS spu_key, min(p.created_at)::date AS ngay_tao
          FROM ${fq('dim_product')} p GROUP BY 1
        ) cr ON cr.spu_key = f.spu_key`
            : '';
        const maLbl = sqlMaCuMoiAtSale('f', dimMa.dim, 'cr');
        return dbQuery(
          `
      SELECT ${maLbl} AS ma_cu_moi,
             sum(f.order_revenue_vnd)::float AS dt
      FROM ${sqlNguonDtTheoMa(['$1', '$2'], q)} f
      ${dimMa.join}
      ${maJoin}
      WHERE f.ngay BETWEEN $1::date AND $2::date ${ffMa.where}
        ${notDichVuDt(dimMa.dim)}
      GROUP BY 1 ORDER BY dt DESC`,
          pMa
        );
      },
      () => dbQuery(
        `
      SELECT f.ngay::text AS ngay,
             coalesce(sum(f.order_revenue_vnd) FILTER (
               WHERE ${sqlOverviewDtChotPred(dimDailyExt.dim)}
             ),0)::float AS dt,
             coalesce(sum(f.don_chot) FILTER (
               WHERE ${notDichVuDtPred(dimDailyExt.dim)}
             ),0)::float AS don,
             coalesce(sum(f.so_luong) FILTER (
               WHERE ${notDichVuDtPred(dimDailyExt.dim)}
             ),0)::float AS sl,
             coalesce(sum(f.order_revenue_vnd) FILTER (
               WHERE ${dimDailyExt.dim}.phan_khuc = 'Mã trung gian'
             ),0)::float AS dt_tg
      FROM ${sqlNguonDtTheoMa(['$1', '$2'], q)} f
      ${dimDailyExt.join}
      WHERE f.ngay BETWEEN $1::date AND $2::date ${ffDailyExt.where}
      GROUP BY f.ngay ORDER BY f.ngay`,
        pDailyExt
      ),
      () => dbQuery(
        `
      SELECT coalesce(sum(f.order_revenue_vnd),0)::float AS dt
      FROM ${sqlNguonDtTheoMa()} f
      JOIN ${fq('dim_spu')} d ON d.spu_key = f.spu_key
      ${ffTg.join}
      WHERE f.ngay BETWEEN $1::date AND $2::date ${ffTg.where}
        AND d.phan_khuc = 'Mã trung gian'
        AND coalesce(d.loai_tru_doanh_thu, false) = false`,
        pTg
      ),
      () => {
        const pChotPrev = [prevFrom, prevTo];
        if (overviewDtChotKpiFromOrders(q)) {
          return Promise.resolve({ rows: [{ dt: 0 }] });
        }
        const ffChotPrev = factFilters(q, pChotPrev, 'f');
        const dimChotPrev = ensureDimJoin(ffChotPrev);
        return dbQuery(
          `
          SELECT coalesce(sum(f.order_revenue_vnd),0)::float AS dt
          FROM ${sqlNguonDtTheoMa(['$1', '$2'], q)} f
          ${dimChotPrev.join}
          WHERE f.ngay BETWEEN $1::date AND $2::date ${ffChotPrev.where}
            ${overviewDtChotWhere(dimChotPrev.dim)}`,
          pChotPrev
        );
      },
      () => dbQuery(
        `
      SELECT coalesce(sum(f.order_revenue_vnd),0)::float AS dt
      FROM ${sqlNguonDtTheoMa()} f
      JOIN ${fq('dim_spu')} d ON d.spu_key = f.spu_key
      ${ffTgPrev.join}
      WHERE f.ngay BETWEEN $1::date AND $2::date ${ffTgPrev.where}
        AND d.phan_khuc = 'Mã trung gian'
        AND coalesce(d.loai_tru_doanh_thu, false) = false`,
        pTgPrev
      ),
      () => dbQuery(
        `
      WITH ${sqlSpuActiveCte(spuPPrev, prevFrom, prevTo, q.kho, tonAsOfPrev)}
      SELECT count(*)::int AS so_spu
      FROM ${fq('dim_spu')} d
      INNER JOIN spu_active sa ON sa.spu_key = d.spu_key
      WHERE 1=1 ${spuDimPrev} ${notBoPrev}
        AND coalesce(d.loai_ma,'Sản phẩm') = 'Sản phẩm'
        AND coalesce(d.phan_khuc,'') NOT IN ('Mã trung gian','Dịch vụ/Đặt hàng')`,
        spuPPrev
      ),
      () => dbQuery(
        `
      SELECT coalesce(sum(po.so_luong_con_thieu),0)::float AS dang_ve,
             coalesce(sum(po.so_luong_con_thieu) FILTER (WHERE po.han_giao < CURRENT_DATE),0)::float AS qua_han
      FROM ${fq('fact_po_moi_nhat')} po
      ${ffPo.join}
      WHERE coalesce(po.so_luong_con_thieu,0) > 0 ${ffPo.where}`,
        pPo
      ),
      () => dbQuery(
        `
      SELECT coalesce(sum(${tienTc(sqlOrderDtClean('o'))}),0)::float AS dt,
             count(*) FILTER (WHERE ${sqlDemTc('o')})::int AS don
      FROM ${fq('fact_don_hang_moi_nhat')} o
      ${sqlJoinOrderDtClean('o')}
      WHERE ${sqlTcPred('o')} ${khoTc}
        AND ${sqlDonKhongChiHop('o')}`,
        pTc
      ),
    ]));
    const pOrdDt = [from, to, prevFrom, prevTo];
    let khoOrd = '';
    if (q.kho && q.kho !== 'All') khoOrd = ` AND o.kho = ${pushKho(pOrdDt, q.kho)}`;
    const scopeOrd = sqlOverviewOrderScope(q, pOrdDt);
    const ordDtP = chayTruoc(
      vnRollup
        ? Promise.resolve({
            rows: [{
              dt_xuat: Number(vnRollup.dt_xuat) || 0,
              dt_xuat_prev: Number(vnRollup.dt_xuat_prev) || 0,
              dt_tc: Number(vnRollup.dt_tc) || 0,
              dt_tc_prev: Number(vnRollup.dt_tc_prev) || 0,
            }],
          })
        : dbQuery(
        `
      SELECT
        coalesce(sum((${tienXuat(sqlOrderDtClean('o'))})) FILTER (
          WHERE o.ngay_xuat IS NOT NULL AND o.ngay_xuat BETWEEN $1::date AND $2::date
        ), 0)::float AS dt_xuat,
        coalesce(sum((${tienXuat(sqlOrderDtClean('o'))})) FILTER (
          WHERE o.ngay_xuat IS NOT NULL AND o.ngay_xuat BETWEEN $3::date AND $4::date
        ), 0)::float AS dt_xuat_prev,
        coalesce(sum((${tienTc(sqlOrderDtClean('o'))})) FILTER (
          WHERE ${sqlTcPred('o', '$1', '$2')}
        ), 0)::float AS dt_tc,
        coalesce(sum((${tienTc(sqlOrderDtClean('o'))})) FILTER (
          WHERE ${sqlTcPred('o', '$3', '$4')}
        ), 0)::float AS dt_tc_prev
      FROM ${fq('fact_don_hang_moi_nhat')} o
      ${sqlJoinOrderDtClean('o')}
      WHERE (
          (o.ngay_xuat IS NOT NULL AND o.ngay_xuat BETWEEN $3::date AND $2::date)
          OR (o.ngay_thanh_cong BETWEEN $3::date AND $2::date)
        )
        ${khoOrd}${scopeOrd}`,
        pOrdDt
      )
    );
    const spuByPkP = chayTruoc(querySpuByPk());
    const tgChotP = chayTruoc(maTrungGianLucChot(from, to, q.kho));
    // Mã ngoại lệ (VN): trông như bị loại nhưng vẫn tính — để kiểm tra, KHÔNG đổi cách tính.
    //  • Mã đầu Q (đồ bạc mẫu, đá rời): cửa hàng không dán lại mã được → tính DT + tồn bình thường.
    //  • Mã «SL bán âm»: bỏ khỏi DT, vẫn tính tồn.
    //  • Cảnh báo: đá rời tạo trong 60 ngày mà mã không đầu G (quy ước đá quý = G).
    let ngoaiLeP = Promise.resolve([]);
    if (currentSchema() === 'vietnam') {
      const DA_RE = `'^[[:space:]]*(viên[[:space:]]+)?(đá|moissanite|moiss|sapphire|ruby|garnet|topaz|tourmaline|kim[[:space:]]*cương|kimlab|opal|zircon|thạch[[:space:]]*anh)|^[[:space:]]*(cặp|bộ)[[:space:]]+(ruby|đá|sapphire)'`;
      ngoaiLeP = chayTruoc(
        dbQuery(
          `
        WITH ton AS (
          SELECT t.spu_key, sum(t.inventory_qty)::float AS sl_ton, sum(t.inventory_value)::float AS gt_ton
          FROM ${fq('fact_ton_kho_moi_nhat')} t
          WHERE t.ngay = $3::date AND coalesce(t.inventory_qty, 0) <> 0 ${sqlTonKhoScope('t')}
          GROUP BY t.spu_key
        ),
        ban AS (
          SELECT f.spu_key, sum(f.order_revenue_vnd)::float AS dt
          FROM ${sqlNguonDtTheoMa(['$1', '$2'], q, true)} f
          WHERE f.ngay BETWEEN $1::date AND $2::date
          GROUP BY f.spu_key
        ),
        moi AS (
          SELECT p.spu AS spu_key, min(p.created_at)::date AS ngay_tao
          FROM ${fq('dim_product')} p
          WHERE p.spu IS NOT NULL GROUP BY p.spu
        ),
        x AS (
          SELECT d.spu_key, d.ten_san_pham, d.phan_khuc,
                 CASE
                   WHEN l.spu_key IS NOT NULL THEN 'SL bán âm (trả > bán)'
                   WHEN coalesce(d.ten_san_pham,'') ~* ${DA_RE} THEN 'Đá rời mã Q (quy ước đá quý là G)'
                   ELSE 'Đồ bạc / hàng mẫu mã Q'
                 END AS ly_do,
                 (l.spu_key IS NULL) AS tinh_dt,
                 true AS tinh_ton,
                 false AS canh_bao
          FROM ${fq('dim_spu')} d
          LEFT JOIN ${fq('spu_loai_tru_doanh_thu')} l
            ON l.spu_key = d.spu_key AND l.ly_do = 'SL bán âm (trả > bán)'
          WHERE l.spu_key IS NOT NULL
             OR (upper(left(btrim(d.spu_key), 1)) = 'Q' AND upper(left(btrim(d.spu_key), 2)) <> 'Q9')
          UNION ALL
          SELECT d.spu_key, d.ten_san_pham, d.phan_khuc,
                 'Đá rời tạo ' || to_char(m.ngay_tao, 'DD/MM') || ' nhưng mã không đầu G' AS ly_do,
                 true, true, true
          FROM ${fq('dim_spu')} d
          JOIN moi m ON m.spu_key = d.spu_key
          WHERE m.ngay_tao >= current_date - 60
            AND upper(left(btrim(d.spu_key), 1)) NOT IN ('G', 'Q')
            AND coalesce(d.ten_san_pham,'') ~* ${DA_RE}
        )
        SELECT x.spu_key, x.ten_san_pham, x.phan_khuc, x.ly_do, x.tinh_dt, x.tinh_ton, x.canh_bao,
               coalesce(t.sl_ton, 0)::float AS sl_ton, coalesce(t.gt_ton, 0)::float AS gt_ton,
               coalesce(b.dt, 0)::float AS dt
        FROM x
        LEFT JOIN ton t ON t.spu_key = x.spu_key
        LEFT JOIN ban b ON b.spu_key = x.spu_key
        WHERE x.canh_bao OR coalesce(t.sl_ton, 0) <> 0 OR coalesce(b.dt, 0) <> 0
        ORDER BY x.canh_bao DESC, coalesce(t.gt_ton, 0) DESC, coalesce(b.dt, 0) DESC, x.spu_key`,
          [from, to, tonAsOf]
        ).then((r) => r.rows)
      );
    }
    // Mã nằm sai nhóm (xếp theo chữ cái đầu nhưng tên gọi là nhóm khác): chỉ liệt kê, vẫn tính DT + tồn.
    const saiNhomP = chayTruoc(
      dbQuery(
        `
        WITH ton AS (
          SELECT t.spu_key, sum(t.inventory_qty)::float AS sl_ton, sum(t.inventory_value)::float AS gt_ton
          FROM ${fq('fact_ton_kho_moi_nhat')} t
          WHERE t.ngay = $3::date AND coalesce(t.inventory_qty, 0) <> 0 ${sqlTonKhoScope('t')}
          GROUP BY t.spu_key
        ),
        ban AS (
          SELECT f.spu_key, sum(f.order_revenue_vnd)::float AS dt
          FROM ${sqlNguonDtTheoMa(['$1', '$2'], q, true)} f
          WHERE f.ngay BETWEEN $1::date AND $2::date
          GROUP BY f.spu_key
        )
        SELECT d.spu_key, d.ten_san_pham, d.chung_loai, d.chung_loai_pos, d.loai_ma, d.phan_khuc,
               coalesce(t.sl_ton, 0)::float AS sl_ton, coalesce(t.gt_ton, 0)::float AS gt_ton,
               coalesce(b.dt, 0)::float AS dt
        FROM ${fq('dim_spu')} d
        LEFT JOIN ton t ON t.spu_key = d.spu_key
        LEFT JOIN ban b ON b.spu_key = d.spu_key
        WHERE (t.spu_key IS NOT NULL OR coalesce(b.dt, 0) <> 0)
          AND coalesce(d.phan_khuc,'') NOT IN ('Mã trung gian','Dịch vụ/Đặt hàng')`,
        [from, to, tonAsOf]
      ).then((r) => r.rows)
    );

    const [
      kpiRes,
      spuBreakRes,
      spuBoRes,
      spuBanKyRes,
      byKhoRes,
      byMaRes,
      dailyExtRes,
      trungGianRes,
      kpiPrevRes,
      tgPrevRes,
      spuPrevRes,
      poRes,
      tcRes,
    ] = await chinhP;
    const spuByPkRes = await spuByPkP;

    const kpi = kpiRes.rows[0];
    const spuBreak = spuBreakRes.rows[0];
    const spuByPk = spuByPkRes.rows;
    const pkLuongBanRows = overviewPkLuongBanFromByPk(spuByPk);
    const spuBo = spuBoRes.rows;
    const ngoaiLe = await ngoaiLeP;
    const saiNhom = (await saiNhomP)
      .map((r) => ({ ...r, nhom_dung: nhomDungNeuSai(r) }))
      .filter((r) => r.nhom_dung)
      .sort((a, b) => b.gt_ton + b.dt - (a.gt_ton + a.dt));
    const spuBanKy = spuBanKyRes.rows[0];
    const byKho = byKhoRes.rows;
    const kpiPrev = kpiPrevRes.rows[0];
    if (vnRollup) kpiPrev.dt = Number(vnRollup.dt_prev) || 0;
    const byMa = vnRollup
      ? asJsonArr(vnRollup.by_ma)
      : byMaRes.rows;
    const dailyExt = dailyExtRes.rows;
    if (vnRollup && Array.isArray(asJsonArr(vnRollup.daily))) {
      const dtByDay = new Map(asJsonArr(vnRollup.daily).map((r) => [r.ngay, Number(r.dt) || 0]));
      for (const row of dailyExt) {
        if (dtByDay.has(row.ngay)) row.dt = dtByDay.get(row.ngay);
      }
    }
    const daily = dailyExt
      .filter((r) => r.ngay >= from && r.ngay <= to)
      .map((r) => ({ ngay: r.ngay, dt: r.dt }));
    const trungGian = trungGianRes.rows[0];
    const tgPrev = tgPrevRes.rows[0];
    const spuPrev = spuPrevRes.rows[0];
    const po = poRes.rows[0];
    const tc = tcRes.rows[0];

    const [dailyDonSpRes, ordDtRes, tonKpiRow, tonKpiPrevRow] = await Promise.all([
      dailyDonP,
      ordDtP,
      tonKpiP,
      tonKpiPrevP,
    ]);
    const dailyDonSp = dailyDonSpRes.rows;
    const sumDonSp = (fromD, toD) =>
      dailyDonSp.reduce(
        (acc, r) => {
          if (r.ngay >= fromD && r.ngay <= toD) {
            acc.don += Number(r.don) || 0;
            acc.sl += Number(r.sl) || 0;
          }
          return acc;
        },
        { don: 0, sl: 0 }
      );
    const donSpCur = sumDonSp(from, to);
    const donSpPrev = sumDonSp(prevFrom, prevTo);
    kpi.don = donSpCur.don;
    kpi.sl = donSpCur.sl;
    kpiPrev.don = donSpPrev.don;
    kpiPrev.sl = donSpPrev.sl;

    const ordDt = ordDtRes.rows[0] || {};
    const dtXuat = Number(ordDt.dt_xuat) || 0;
    const dtXuatPrev = Number(ordDt.dt_xuat_prev) || 0;
    const dtTc = Number(ordDt.dt_tc) || 0;
    const dtTcPrev = Number(ordDt.dt_tc_prev) || 0;
    kpi.dt_xuat = dtXuat;
    kpi.dt_tc = dtTc;
    kpiPrev.dt_xuat = dtXuatPrev;
    kpiPrev.dt_tc = dtTcPrev;

    const tonSlKpi = tonKpiRow?.sl;
    const tonGtKpi = tonKpiRow?.gt;
    const tonSlPrev = tonKpiPrevRow?.sl;
    const tonGtPrev = tonKpiPrevRow?.gt;

    const benchmark = daily.length ? daily.reduce((s, r) => s + r.dt, 0) / daily.length : 0;
    const dtThanhCong = tc?.dt || 0;

    // TB/đơn = DT chốt / số đơn chốt, cùng gồm đơn hủy·hoàn
    const tgChot = await tgChotP;
    const dtTg = tgChot ? tgChot.tong : Number(trungGian.dt) || 0;
    const tbDon = kpi.don ? (Number(kpi.dt) || 0) / kpi.don : null;
    const tbDonPrev = kpiPrev.don ? (Number(kpiPrev.dt) || 0) / kpiPrev.don : null;

    function shiftYmd(ymd, n) {
      const d = new Date(`${ymd}T12:00:00+07:00`);
      d.setDate(d.getDate() + n);
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      return `${y}-${m}-${day}`;
    }
    function pctDelta(cur, prior) {
      const a = Number(cur) || 0;
      const b = Number(prior) || 0;
      if (b > 0) return (a - b) / b;
      if (a > 0) return 1;
      return null;
    }
    function sparkSeries(key, rows = dailyExt) {
      const byDay = new Map(rows.map((r) => [r.ngay, Number(r[key]) || 0]));
      const spark = [];
      for (let day = from; day <= to; day = shiftYmd(day, 1)) {
        spark.push(byDay.get(day) || 0);
      }
      return spark;
    }
    const donByDay = new Map(dailyDonSp.map((r) => [r.ngay, Number(r.don) || 0]));
    const trend = {
      so_spu: {
        pct: pctDelta(spuBreak.so_spu, spuPrev.so_spu),
        delta: (Number(spuBreak.so_spu) || 0) - (Number(spuPrev.so_spu) || 0),
        recent: Number(spuBreak.so_spu) || 0,
        prior: Number(spuPrev.so_spu) || 0,
        spark: [],
      },
      dt: { pct: pctDelta(kpi.dt, kpiPrev.dt), spark: sparkSeries('dt') },
      dt_xuat: { pct: pctDelta(kpi.dt_xuat, kpiPrev.dt_xuat), spark: [] },
      dt_tc: { pct: pctDelta(kpi.dt_tc, kpiPrev.dt_tc), spark: [] },
      don: { pct: pctDelta(kpi.don, kpiPrev.don), spark: sparkSeries('don', dailyDonSp) },
      sl: { pct: pctDelta(kpi.sl, kpiPrev.sl), spark: sparkSeries('sl', dailyDonSp) },
      tb_don: {
        pct: pctDelta(tbDon, tbDonPrev),
        spark: dailyExt
          .filter((r) => r.ngay >= from && r.ngay <= to)
          .map((r) => {
            const d = donByDay.get(r.ngay) || 0;
            return d ? (Number(r.dt) || 0) / d : 0;
          }),
      },
      dt_trung_gian: { pct: pctDelta(dtTg, tgPrev.dt), spark: sparkSeries('dt_tg') },
      sl_ton: {
        pct: tonAsOfPrev ? pctDelta(tonSlKpi, tonSlPrev) : null,
        spark: [],
        ton_as_of: tonAsOf,
        ton_as_of_prev: tonAsOfPrev,
      },
      gt_ton: {
        pct: tonAsOfPrev ? pctDelta(tonGtKpi, tonGtPrev) : null,
        spark: [],
        ton_as_of: tonAsOf,
        ton_as_of_prev: tonAsOfPrev,
      },
      label: trendCompareLabel,
      period_days: periodDays,
      prior_from: prevFrom,
      prior_to: prevTo,
    };

    return {
      from,
      to,
      coverage,
      ton_as_of: tonAsOf,
      ton_as_of_prev: tonAsOfPrev,
      ton_compare_mode: tonCompareMode,
      kpi: {
        ...kpi,
        so_spu: spuBreak.so_spu,
        tb_don: tbDon,
        benchmark,
        dt_trung_gian: dtTg,
        dt_trung_gian_ct: tgChot,
        hang_dang_ve: po.dang_ve,
        sl_qua_han: po.qua_han,
        dt_thanh_cong: dtThanhCong,
        don_thanh_cong: tc?.don || 0,
        ty_le_thanh_cong: kpi.dt ? dtThanhCong / kpi.dt : null,
        sl_ton: Number(tonSlKpi) || 0,
        gt_ton: Number(tonGtKpi) || 0,
      },
      trend,
      spuMeta: {
        tong_dim: spuBreak.tong_dim,
        so_spu: spuBreak.so_spu,
        bo_trung_gian: spuBreak.bo_trung_gian,
        bo_dich_vu: spuBreak.bo_dich_vu,
        so_spu_co_ban: spuBanKy.so_spu_co_ban,
        byPk: spuByPk,
        bo: spuBo,
        ngoai_le: ngoaiLe,
        sai_nhom: saiNhom,
        bo_thu_cong: spuBreak.bo_thu_cong,
        cong_thuc: `${spuBreak.tong_dim} active trong kỳ − ${spuBreak.bo_dich_vu} DV − ${spuBreak.bo_trung_gian} TG − ${spuBreak.bo_thu_cong || 0} thủ công = ${spuBreak.so_spu}`,
      },
      byKho,
      byMa,
      daily,
      pkLuongBan: pkLuongBanRows,
    };
  }
}

async function sanPham(q) {
  const { from, to } = parseRange(q);
  const nguonDt = sqlNguonDtTheoMa();
  const nguonThuc = sqlNguonDtTheoMa(null, null, true); // bảng tồn xấu: bán thật, bỏ đơn hủy/hoàn
  const { prevFrom, prevTo, days, label: compareLabel } = overviewTrendPriorRange(from, to);
    {
    const isGlobal = currentSchema() === 'global';
    const asOfP = tonCuoiKyNgay(from, to, q.kho);
    // Chỉ khi lọc phân khúc thì phần doanh thu mới cần nhãn tại ngày chốt.
    const dimBan =
      isGlobal && q.phan_khuc && q.phan_khuc !== 'All' ? sqlDimPkGlobal((await asOfP) || to) : fq('dim_spu');
    // Doanh thu kỳ: bỏ mã trung gian + dịch vụ, luôn giữ XIVANGVANG (Global đang xếp nó vào «Dịch vụ/Đặt hàng»).
    const giuPk = `(coalesce(d.phan_khuc,'') NOT IN ('Mã trung gian','Dịch vụ/Đặt hàng')
      OR ${sqlGiuDtPred('d.spu_key', 'd.ten_san_pham')})`;
    const excludePk = `AND ${giuPk}`;
    // Global: dịch vụ xi vàng vẫn tính doanh thu nhưng không phải sản phẩm nên không đếm vào «SPU có bán».
    const boDvSpu = isGlobal ? ` AND NOT ${sqlGiuDtPred('d.spu_key', 'd.ten_san_pham')}` : '';

    function buildSaleWhere(params) {
      let where = '';
      if (q.kho && q.kho !== 'All') where += ` AND f.kho = ${pushKho(params, q.kho)}`;
      where += dimWhere(q, params, 'd');
      return where;
    }

    const pCur = [from, to];
    const wCur = buildSaleWhere(pCur);
    const pPrev = [prevFrom, prevTo];
    const wPrev = buildSaleWhere(pPrev);

    const pBoth = [from, to, prevFrom, prevTo];
    let wBothCur = '';
    let wBothPrev = '';
    if (q.kho && q.kho !== 'All') {
      wBothCur += ` AND f.kho = ${pushKho(pBoth, q.kho)}`;
      wBothPrev += ` AND f.kho = ${pushKho(pBoth, q.kho)}`;
    }
    wBothCur += dimWhere(q, pBoth, 'd');
    wBothPrev += dimWhere(q, pBoth, 'd');

    const saleP = Promise.all([
      dbQuery(
        `
        WITH cur AS (
          SELECT coalesce(nullif(d.chung_loai,''),'(trống)') AS nhom,
                 sum(f.order_revenue_vnd)::float AS dt,
                 sum(f.so_luong)::float AS sl
          FROM ${nguonDt} f
          JOIN ${dimBan} d ON d.spu_key = f.spu_key
          WHERE f.ngay BETWEEN $1::date AND $2::date ${wCur} ${excludePk}
          GROUP BY 1
        ),
        tot AS (SELECT nullif(sum(dt),0) AS tong FROM cur)
        SELECT c.nhom, c.dt, c.sl,
               round((c.dt / tot.tong * 100)::numeric, 1)::float AS ty_trong_pct
        FROM cur c, tot
        ORDER BY c.dt DESC
        LIMIT 15`,
        pCur
      ),
      dbQuery(
        `
        WITH cur AS (
          SELECT coalesce(nullif(d.chung_loai,''),'(trống)') AS nhom,
                 sum(f.order_revenue_vnd)::float AS dt
          FROM ${nguonDt} f
          JOIN ${dimBan} d ON d.spu_key = f.spu_key
          WHERE f.ngay BETWEEN $1::date AND $2::date ${wPrev} ${excludePk}
          GROUP BY 1
        ),
        tot AS (SELECT nullif(sum(dt),0) AS tong FROM cur)
        SELECT c.nhom, c.dt,
               round((c.dt / tot.tong * 100)::numeric, 1)::float AS ty_trong_pct
        FROM cur c, tot
        ORDER BY c.dt DESC
        LIMIT 15`,
        pPrev
      ),
      dbQuery(
        `
        WITH cur AS (
          SELECT f.spu_key, d.spunew, d.ten_san_pham, d.phan_khuc,
                 sum(f.order_revenue_vnd)::float AS dt,
                 sum(f.so_luong)::float AS sl,
                 coalesce(sum(f.don_chot),0)::float AS don
          FROM ${nguonDt} f
          JOIN ${dimBan} d ON d.spu_key = f.spu_key
          WHERE f.ngay BETWEEN $1::date AND $2::date ${wBothCur} ${excludePk}
          GROUP BY 1,2,3,4
        ),
        prev AS (
          SELECT f.spu_key, sum(f.order_revenue_vnd)::float AS dt
          FROM ${nguonDt} f
          JOIN ${dimBan} d ON d.spu_key = f.spu_key
          WHERE f.ngay BETWEEN $3::date AND $4::date ${wBothPrev} ${excludePk}
          GROUP BY 1
        ),
        tot AS (SELECT nullif(sum(dt),0) AS tong FROM cur)
        SELECT c.spu_key, c.spunew, c.ten_san_pham, c.phan_khuc, c.dt, c.sl, c.don,
               round((c.dt / tot.tong * 100)::numeric, 2)::float AS pct_dt,
               coalesce(p.dt, 0)::float AS dt_truoc,
               (c.dt - coalesce(p.dt, 0))::float AS delta_dt
        FROM cur c
        CROSS JOIN tot
        LEFT JOIN prev p ON p.spu_key = c.spu_key
        ${isGlobal ? 'WHERE c.dt <> 0 OR c.sl <> 0' : ''}
        ORDER BY c.dt DESC
        ${isGlobal ? '' : 'LIMIT 50'}`,
        pBoth
      ),
      dbQuery(
        `
        SELECT coalesce(sum(f.order_revenue_vnd),0)::float AS dt,
               count(DISTINCT f.spu_key) FILTER (
                 WHERE coalesce(f.so_luong,0) <> 0${boDvSpu}
               )::int AS so_spu
        FROM ${nguonDt} f
        JOIN ${dimBan} d ON d.spu_key = f.spu_key
        WHERE f.ngay BETWEEN $1::date AND $2::date ${wCur} ${excludePk}`,
        pCur
      ),
      dbQuery(
        `
        SELECT coalesce(sum(f.order_revenue_vnd),0)::float AS dt,
               count(DISTINCT f.spu_key) FILTER (
                 WHERE coalesce(f.so_luong,0) <> 0${boDvSpu}
               )::int AS so_spu
        FROM ${nguonDt} f
        JOIN ${dimBan} d ON d.spu_key = f.spu_key
        WHERE f.ngay BETWEEN $1::date AND $2::date ${wPrev} ${excludePk}`,
        pPrev
      ),
      dbQuery(
        `
        SELECT
          coalesce(sum(f.order_revenue_vnd) FILTER (
            WHERE d.phan_khuc = 'Mã trung gian'
          ),0)::float AS dt_tg,
          coalesce(sum(f.order_revenue_vnd) FILTER (
            WHERE ${sqlGiuDtPred('f.spu_key', 'd.ten_san_pham')} OR d.phan_khuc = 'Xi'
          ),0)::float AS dt_xivang
        FROM ${nguonDt} f
        JOIN ${dimBan} d ON d.spu_key = f.spu_key
        WHERE f.ngay BETWEEN $1::date AND $2::date ${wCur}`,
        pCur
      ),
      dbQuery(
        `
        SELECT
          coalesce(sum(f.order_revenue_vnd) FILTER (
            WHERE d.phan_khuc = 'Mã trung gian'
          ),0)::float AS dt_tg,
          coalesce(sum(f.order_revenue_vnd) FILTER (
            WHERE ${sqlGiuDtPred('f.spu_key', 'd.ten_san_pham')} OR d.phan_khuc = 'Xi'
          ),0)::float AS dt_xivang
        FROM ${nguonDt} f
        JOIN ${dimBan} d ON d.spu_key = f.spu_key
        WHERE f.ngay BETWEEN $1::date AND $2::date ${wPrev}`,
        pPrev
      ),
      dbQuery(
        `
        SELECT f.ngay::text AS ngay,
               coalesce(sum(f.order_revenue_vnd) FILTER (
                 WHERE ${giuPk}
               ),0)::float AS dt,
               count(DISTINCT f.spu_key) FILTER (
                 WHERE ${giuPk}
                   AND coalesce(f.so_luong,0) <> 0${boDvSpu}
               )::int AS so_spu,
               count(DISTINCT coalesce(nullif(d.chung_loai,''),'(trống)')) FILTER (
                 WHERE ${giuPk}
               )::int AS so_nhom,
               coalesce(sum(f.order_revenue_vnd) FILTER (
                 WHERE d.phan_khuc = 'Mã trung gian'
               ),0)::float AS dt_tg,
               coalesce(sum(f.order_revenue_vnd) FILTER (
                 WHERE ${sqlGiuDtPred('f.spu_key', 'd.ten_san_pham')} OR d.phan_khuc = 'Xi'
               ),0)::float AS dt_xivang
        FROM ${nguonDt} f
        JOIN ${dimBan} d ON d.spu_key = f.spu_key
        WHERE f.ngay BETWEEN $1::date AND $2::date ${wCur}
        GROUP BY f.ngay
        ORDER BY f.ngay`,
        pCur
      ),
    ]);

    let asOf = await asOfP;
    if (!asOf) {
      const pSnap = [];
      let khoSnap = '';
      if (q.kho && q.kho !== 'All') khoSnap = ` AND t.kho = ${pushKho(pSnap, q.kho)}`;
      asOf = (
        await dbQuery(
          `SELECT max(t.ngay)::text AS d FROM ${fq('fact_ton_kho_moi_nhat')} t WHERE 1=1 ${khoSnap}`,
          pSnap
        )
      ).rows[0]?.d || null;
    }
    const spuP = [];
    const spuDim = dimWhere(q, spuP, 'd');
    const spuActiveCte = sqlSpuActiveCte(spuP, from, to, q.kho, asOf);
    const boKeys = SPU_BO_THU_CONG.map((k) => k.toUpperCase());
    const boIn = sqlInList(spuP, boKeys);
    const notBo = boIn ? `AND upper(d.spu_key) NOT IN (${boIn})` : '';
    const byPkP = dbQuery(
      `
      WITH ${spuActiveCte}
      SELECT coalesce(d.phan_khuc,'(trống)') AS phan_khuc,
             count(*)::int AS so_ma,
             CASE
               WHEN coalesce(d.phan_khuc,'') IN ('Mã trung gian','Dịch vụ/Đặt hàng','Xi') THEN false
               ELSE true
             END AS tinh_vao_tong
      FROM ${sqlDimPkGlobal(asOf || to)} d
      INNER JOIN spu_active sa ON sa.spu_key = d.spu_key
      WHERE 1=1 ${spuDim} ${notBo}
      GROUP BY d.phan_khuc
      ORDER BY tinh_vao_tong DESC, so_ma DESC`,
      spuP
    );

    let topTonP = Promise.resolve({ rows: [] });
    if (asOf && isGlobal) {
      // Global: tồn xấu theo từng kho, hai kho Nhật tính chung — dùng lại đúng phép tính trang Tồn kho cuối kỳ.
      const { p: pXau, baseCte } = tonKhoCte({ ...q, phan_khuc: 'All' }, asOf);
      const tu = pushParams(pXau, from);
      const den = pushParams(pXau, to);
      const wBan = q.kho && q.kho !== 'All' ? ` AND f.kho = ${pushKho(pXau, q.kho)}` : '';
      topTonP = dbQuery(
        `${baseCte},
        xau AS (SELECT * FROM filtered WHERE phan_khuc = 'Tồn xấu'),
        ban AS (
          SELECT f.spu_key, sum(f.order_revenue_vnd)::float AS dt, sum(f.so_luong)::float AS sl, coalesce(sum(f.don_chot),0)::float AS don
          FROM ${nguonThuc} f
          JOIN ${fq('dim_spu')} d ON d.spu_key = f.spu_key
          WHERE f.ngay BETWEEN ${tu}::date AND ${den}::date ${wBan} ${excludePk}
            AND (f.spu_key, ${sqlNhomKho('f.kho')}) IN (SELECT x.spu_key, ${sqlNhomKho('x.kho')} FROM xau x)
          GROUP BY 1
        )
        SELECT x.spu_key, x.spunew, x.ten_san_pham, 'Tồn xấu'::text AS phan_khuc,
               string_agg(x.kho, '|' ORDER BY x.kho) AS kho,
               sum(x.gt)::float AS gt, sum(x.sl)::float AS sl_ton,
               coalesce(max(b.dt), 0)::float AS dt, coalesce(max(b.sl), 0)::float AS sl, coalesce(max(b.don), 0)::float AS don
        FROM xau x
        LEFT JOIN ban b ON b.spu_key = x.spu_key
        GROUP BY x.spu_key, x.spunew, x.ten_san_pham
        ORDER BY gt DESC NULLS LAST, x.spu_key`,
        pXau
      );
    } else if (asOf) {
      // VN: chỉ Tồn xấu (sl_30 = 0), gộp mọi kho theo SPU — mã còn bán ở kho khác thì không tính tồn xấu.
      const gopKho = currentSchema() === 'vietnam';
      const khoKey = () => "''::text";
      const pTon = [asOf, from, to];
      let wTon = sqlTonKhoScope('t');
      let wSale = '';
      let wMetricKho = sqlTonKhoScope('f');
      if (q.kho && q.kho !== 'All') {
        wTon += ` AND t.kho = ${pushKho(pTon, q.kho)}`;
        wSale += ` AND f.kho = ${pushKho(pTon, q.kho)}`;
        // VN: số bán luôn gộp mọi kho, kể cả khi lọc 1 kho (lọc kho chỉ áp cho tồn).
        if (!gopKho) wMetricKho += ` AND ${sqlThuocNhomKho('f.kho', pushParams(pTon, q.kho), q.kho)}`;
      }
      const qNoPk = { ...q, phan_khuc: 'All' };
      wTon += dimWhere(qNoPk, pTon, 'd');
      wSale += dimWhere(qNoPk, pTon, 'd');
      topTonP = dbQuery(
          `
          WITH metric AS (
            SELECT f.spu_key, ${khoKey('f.kho')} AS kho, ${sqlSumSlInPkWindow('f.so_luong', 'f.ngay', '$1', 'd.ten_san_pham', 'f.kho')} AS sl_30
            FROM ${fq('fact_doanh_thu_moi_nhat')} f
            JOIN ${fq('dim_spu')} d ON d.spu_key = f.spu_key
            WHERE ${sqlMetricBanOuterWhere('f.ngay', '$1')}
              ${wMetricKho}
            GROUP BY 1, 2
          ),
          sale AS (
            SELECT f.spu_key,
                   ${khoKey('f.kho')} AS kho,
                   sum(f.order_revenue_vnd)::float AS dt,
                   sum(f.so_luong)::float AS sl,
                   coalesce(sum(f.don_chot),0)::float AS don
            FROM ${nguonThuc} f
            JOIN ${fq('dim_spu')} d ON d.spu_key = f.spu_key
            WHERE f.ngay BETWEEN $2::date AND $3::date ${wSale} ${excludePk}
            GROUP BY 1, 2
          ),
          base AS (
            SELECT t.spu_key, ${khoKey('t.kho')} AS kho, d.spunew, d.ten_san_pham,
                   sum(t.inventory_value)::float AS gt,
                   sum(t.inventory_qty)::float AS sl_ton,
                   coalesce(m.sl_30, 0)::float AS sl_30
            FROM ${fq('fact_ton_kho_moi_nhat')} t
            JOIN ${dimBan} d ON d.spu_key = t.spu_key
            LEFT JOIN metric m ON m.spu_key = t.spu_key AND m.kho = ${khoKey('t.kho')}
            LEFT JOIN ${sqlVeKhoChuaDu60('$1', true)} ve ON ve.spu_key = t.spu_key
            WHERE t.ngay = $1::date ${wTon}
              AND btrim(coalesce(t.kho, '')) <> ''
              AND NOT ${sqlLaHangMoi('m.sl_30', 'd.ngay_tao_ma', '$1', 'd.ten_san_pham')}
              AND ${sqlLaHangVuaVe('m.sl_30', 'd.ten_san_pham', 've.ngay_co_hang', '$1')} IS NOT TRUE
              ${sqlTonKhoDimIn('d', 't', { q, requireInventoryQty: true })}
            GROUP BY 1, 2, d.spunew, d.ten_san_pham, m.sl_30
          )
          SELECT b.spu_key, b.spunew, b.ten_san_pham,
                 'Tồn xấu'::text AS phan_khuc,
                 sum(b.gt)::float AS gt,
                 sum(b.sl_ton)::float AS sl_ton,
                 coalesce(sum(s.dt), 0)::float AS dt,
                 coalesce(sum(s.sl), 0)::float AS sl,
                 coalesce(sum(s.don), 0)::float AS don
          FROM base b
          LEFT JOIN sale s ON s.spu_key = b.spu_key AND s.kho = b.kho
          WHERE coalesce(b.sl_30, 0) = 0
          GROUP BY b.spu_key, b.spunew, b.ten_san_pham
          ORDER BY gt DESC NULLS LAST
          LIMIT 50`,
          pTon
        );
    }

    // Phân khúc + SL 30 ngày của danh sách bán: lùi từ ngày chốt, gộp mọi kho, theo quy tắc riêng của từng thị trường.
    const pkSpuP = isGlobal
      ? dbQuery(`SELECT d.spu_key, d.phan_khuc, d.sl_30_ngay FROM ${sqlDimPkGlobal(asOf || to)} d`)
      : dbQuery(
          `WITH ${sqlDimPkTaiNgayCte('$1')}
           SELECT d.spu_key, d.phan_khuc, coalesce(b.sl_30, 0) AS sl_30_ngay FROM dpk d LEFT JOIN dpk_ban b ON b.spu_key = d.spu_key`,
          [asOf || to]
        );
    const [byPkRes, topTonRes, saleRows, pkSpuRes] = await Promise.all([byPkP, topTonP, saleP, pkSpuP]);
    const topTon = topTonRes.rows || [];
    const [byNhomRes, byNhomPrevRes, topDtRes, kpiCurRes, kpiPrevRes, extraDtRes, extraDtPrevRes, dailyRes] = saleRows;
    const byPk = byPkRes.rows;
    const byNhom = byNhomRes.rows;
    const pkSpu = new Map(pkSpuRes.rows.map((r) => [r.spu_key, r]));
    const topDt = topDtRes.rows.map((r) => {
      const x = pkSpu.get(r.spu_key);
      return { ...r, phan_khuc: x ? x.phan_khuc : null, sl_30: x ? Number(x.sl_30_ngay) || 0 : null };
    });
    function countNhom80(rows) {
      if (!rows?.length) return 0;
      let cum = 0;
      let n = 0;
      for (const r of rows) {
        n += 1;
        cum += Number(r.ty_trong_pct) || 0;
        if (cum >= 80) break;
      }
      return n;
    }
    const soNhom80 = countNhom80(byNhom);
    const soNhom80Truoc = countNhom80(byNhomPrevRes.rows);

    const kpiCur = kpiCurRes.rows[0] || { dt: 0, so_spu: 0 };
    const kpiPrev = kpiPrevRes.rows[0] || { dt: 0, so_spu: 0 };
    const extra = extraDtRes.rows[0] || { dt_tg: 0, dt_xivang: 0 };
    const extraPrev = extraDtPrevRes.rows[0] || { dt_tg: 0, dt_xivang: 0 };
    const dt = Number(kpiCur.dt) || 0;
    const dtTruoc = Number(kpiPrev.dt) || 0;
    const tgChot = await maTrungGianLucChot(from, to, q.kho);
    const dtTg = tgChot ? tgChot.tong : Number(extra.dt_tg) || 0;
    const dtTgTruoc = Number(extraPrev.dt_tg) || 0;
    const dtXivang = Number(extra.dt_xivang) || 0;
    const dtXivangTruoc = Number(extraPrev.dt_xivang) || 0;

    function shiftYmd(ymd, n) {
      const d = new Date(`${ymd}T12:00:00+07:00`);
      d.setDate(d.getDate() + n);
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      return `${y}-${m}-${day}`;
    }
    function sparkSeries(rows, key) {
      const byDay = new Map((rows || []).map((r) => [r.ngay, Number(r[key]) || 0]));
      const spark = [];
      for (let day = from; day <= to; day = shiftYmd(day, 1)) {
        spark.push(byDay.get(day) || 0);
      }
      return spark;
    }
    const daily = dailyRes.rows || [];
    const pctDelta = (cur, prev) => {
      const c = Number(cur) || 0;
      const p = Number(prev) || 0;
      if (p) return (c - p) / p;
      return null;
    };

    return {
      from,
      to,
      prevFrom,
      prevTo,
      days,
      compare_label: compareLabel,
      asOf,
      kpi: {
        dt,
        dt_truoc: dtTruoc,
        delta_pct: pctDelta(dt, dtTruoc),
        so_spu: Number(kpiCur.so_spu) || 0,
        so_spu_truoc: Number(kpiPrev.so_spu) || 0,
        dt_trung_gian: dtTg,
        dt_trung_gian_ct: tgChot,
        dt_trung_gian_truoc: dtTgTruoc,
        dt_xivang: dtXivang,
        dt_xivang_truoc: dtXivangTruoc,
        so_nhom_80: soNhom80,
        so_nhom_80_truoc: soNhom80Truoc,
      },
      trend: {
        dt: { spark: sparkSeries(daily, 'dt') },
        so_spu: { spark: sparkSeries(daily, 'so_spu') },
        dt_trung_gian: { spark: sparkSeries(daily, 'dt_tg'), pct: pctDelta(dtTg, dtTgTruoc) },
        dt_xivang: { spark: sparkSeries(daily, 'dt_xivang'), pct: pctDelta(dtXivang, dtXivangTruoc) },
        so_nhom: { spark: sparkSeries(daily, 'so_nhom') },
      },
      byPk,
      byNhom,
      top: topDt,
      topDt,
      topTon,
      warn_dt: dtTg,
    };
  }
}

/** Giống PBI: VAR d = MAX(fact_ton_kho[ngay]) trong kỳ → chỉ SUM tồn ngày d (không cộng cả kỳ). */
async function tonCuoiKyNgay(from, to, kho) {
  const p = [from, to];
  let khoSql = '';
  if (kho && kho !== 'All') khoSql = ` AND t.kho = ${pushKho(p, kho)}`;

  let asOf = (
    await dbQuery(
      `SELECT max(t.ngay)::text AS d
       FROM ${fq('fact_ton_kho_moi_nhat')} t
       WHERE t.ngay BETWEEN $1::date AND $2::date ${khoSql}`,
      p
    )
  ).rows[0].d;

  // Không có dòng trong kỳ → lùi về ngày tồn gần nhất ≤ cuối kỳ
  if (!asOf) {
    const p2 = [to];
    let kho2 = '';
    if (kho && kho !== 'All') kho2 = ` AND t.kho = ${pushKho(p2, kho)}`;
    asOf = (
      await dbQuery(
        `SELECT max(t.ngay)::text AS d
         FROM ${fq('fact_ton_kho_moi_nhat')} t
         WHERE t.ngay <= $1::date ${kho2}`,
        p2
      )
    ).rows[0].d;
  }

  return asOf;
}

const KHO_GOP_VN = 'Tất cả kho';

/** CTE tồn cuối kỳ — phân khúc theo SL 30n tại đúng kho (không dùng dim.phan_khuc). */
function tonKhoCte(q, asOf) {
  const p = [asOf];
  let wTon = sqlTonKhoScope('t');
  let wMetricKho = sqlTonKhoScope('f');
  if (q.kho && q.kho !== 'All') {
    wTon += ` AND t.kho = ${pushKho(p, q.kho)}`;
    // VN: phân khúc luôn theo số bán gộp mọi kho, kể cả khi lọc 1 kho (lọc kho chỉ áp cho tồn).
    if (currentSchema() !== 'vietnam') wMetricKho += ` AND ${sqlThuocNhomKho('f.kho', pushParams(p, q.kho), q.kho)}`;
  }
  const qNoPk = { ...q, phan_khuc: 'All' };
  wTon += dimWhere(qNoPk, p, 'd');

  let pkFilter = '';
  if (q.phan_khuc && q.phan_khuc !== 'All') {
    pkFilter = ` WHERE phan_khuc = ${pushMuc(p, q.phan_khuc)}`;
  }

  // VN: SL bán 30n gộp mọi kho theo SPU (mã còn bán ở kho khác thì không tồn xấu). Global: theo kho, hai kho Nhật tính chung.
  const mKho = currentSchema() === 'vietnam' ? (_c) => "''::text" : sqlNhomKho;
  // VN gộp tồn mọi kho theo SPU (1 dòng / mã); Global tách từng kho.
  const khoTon = currentSchema() === 'vietnam' ? `'${KHO_GOP_VN}'::text` : 't.kho';
  const laGlobal = currentSchema() === 'global';
  const baseCte = `
      WITH ve_kho AS MATERIALIZED ${sqlVeKhoChuaDu60('$1', !laGlobal)},
      metric AS (
        SELECT f.spu_key, ${mKho('f.kho')} AS kho, ${sqlSumSlInPkWindow('f.so_luong', 'f.ngay', '$1', 'd.ten_san_pham', 'f.kho')} AS sl_30
        FROM ${fq('fact_doanh_thu_moi_nhat')} f
        JOIN ${fq('dim_spu')} d ON d.spu_key = f.spu_key
        WHERE ${sqlMetricBanOuterWhere('f.ngay', '$1')}
          ${wMetricKho}
        GROUP BY 1, 2
      ),
      base AS (
        SELECT t.spu_key, ${khoTon} AS kho, d.spunew, d.ten_san_pham, d.chung_loai,
               sum(t.inventory_qty)::float AS sl,
               sum(t.inventory_value)::float AS gt,
               coalesce(m.sl_30, 0)::float AS sl_30,
               CASE WHEN ${laGlobal ? sqlLaCheTacMoiVe('m.sl_30', 'd.ten_san_pham', 've.ngay_ve') : sqlLaHangMoi('m.sl_30', 'd.ngay_tao_ma', '$1', 'd.ten_san_pham')}
                      OR ${sqlLaHangVuaVe('m.sl_30', 'd.ten_san_pham', 've.ngay_co_hang', '$1')} THEN 'Hàng mới'
                    ELSE ${sqlPkFromSlBan('m.sl_30', 'd.ten_san_pham', { kho: 't.kho' })} END AS phan_khuc
        FROM ${fq('fact_ton_kho_moi_nhat')} t
        JOIN ${fq('dim_spu')} d ON d.spu_key = t.spu_key
        LEFT JOIN metric m ON m.spu_key = t.spu_key AND m.kho = ${mKho('t.kho')}
        LEFT JOIN ve_kho ve ON ve.spu_key = t.spu_key AND ve.kho = ${mKho('t.kho')}
        WHERE t.ngay = $1::date ${wTon}
          ${sqlTonKhoDimIn('d', 't', { q: qNoPk, requireInventoryQty: true })}
        GROUP BY 1, 2, d.spunew, d.ten_san_pham, d.chung_loai, d.ngay_tao_ma, m.sl_30, ve.ngay_ve, ve.ngay_co_hang
      ),
      filtered AS (
        SELECT * FROM base
        ${pkFilter}
      )`;
  return { p, baseCte };
}

/**
 * Global: danh mục SPU với phân khúc tính lùi từ ngày chốt (30 ngày, «(CHẾ TÁC)» 60), gộp mọi kho.
 * dim_spu.phan_khuc chỉ đúng tại lần nạp danh mục nên cũ khi xem ngày khác. Trả về bảng con thay cho dim_spu; VN giữ nguyên.
 */
function sqlDimPkGlobal(moc) {
  if (currentSchema() !== 'global' || !/^\d{4}-\d{2}-\d{2}$/.test(String(moc || ''))) return fq('dim_spu');
  const m = `'${moc}'::date`;
  const dauKy = `(${m} - (${sqlTuoiMaDays('d0.ten_san_pham')}) * INTERVAL '1 day')::date`;
  return `(
      SELECT d0.spu_key, d0.spunew, d0.ten_san_pham, d0.chung_loai, d0.chung_loai_pos, d0.loai_ma, d0.ma_cu_moi,
             d0.ngay_tao_ma, d0.loai_tru_doanh_thu,
             coalesce(b0.sl_30, 0) AS sl_30_ngay, ${m} AS ngay_chot_phan_khuc,
             CASE WHEN d0.phan_khuc IN ('Mã trung gian', 'Dịch vụ/Đặt hàng', 'Xi')
                    OR (d0.phan_khuc IS NULL AND d0.loai_ma IS DISTINCT FROM 'Sản phẩm') THEN d0.phan_khuc
                  WHEN coalesce(b0.sl_30, 0) = 0
                    AND (n0.ngay_nhap_dau BETWEEN ${dauKy} AND ${m} OR d0.ngay_tao_ma BETWEEN ${dauKy} AND ${m}) THEN 'Hàng mới'
                  WHEN ${sqlLaCheTacMoiVe('b0.sl_30', 'd0.ten_san_pham', 've0.ngay_ve')}
                    OR ${sqlLaHangVuaVe('b0.sl_30', 'd0.ten_san_pham', 've0.ngay_co_hang', m)} THEN 'Hàng mới'
                  ELSE ${sqlPkFromSlBan('b0.sl_30', 'd0.ten_san_pham')} END AS phan_khuc
      FROM ${fq('dim_spu')} d0
      LEFT JOIN (
        SELECT f1.spu_key, ${sqlSumSlInPkWindow('f1.so_luong', 'f1.ngay', m, 'd1.ten_san_pham')} AS sl_30
        FROM ${fq('fact_doanh_thu_moi_nhat')} f1
        JOIN ${fq('dim_spu')} d1 ON d1.spu_key = f1.spu_key
        WHERE ${sqlMetricBanOuterWhere('f1.ngay', m)}
        GROUP BY f1.spu_key
      ) b0 ON b0.spu_key = d0.spu_key
      LEFT JOIN (
        SELECT spu_key, min(ngay)::date AS ngay_nhap_dau
        FROM ${fq('fact_ton_kho_moi_nhat')} WHERE coalesce(import_qty, 0) <> 0 GROUP BY spu_key
      ) n0 ON n0.spu_key = d0.spu_key
      LEFT JOIN ${sqlVeKhoChuaDu60(m, true)} ve0 ON ve0.spu_key = d0.spu_key
    )`;
}

function bumpSqlParams(sql, offset) {
  if (!offset) return sql;
  return sql.replace(/\$(\d+)/g, (_, n) => `$${Number(n) + offset}`);
}

/** Tồn đầu / nhập / xuất trong kỳ từ fact_ton_kho — cùng lọc dim Tồn kho (+ chip phân nhóm/mã/SPU). */
async function tonKhoLuongKyDim(q, from, to, asOf) {
  if (currentSchema() !== 'global' || !asOf) return null;

  const runKeys = q.phan_khuc && q.phan_khuc !== 'All';
  const p = [from, to];
  let wTon = sqlTonKhoScope('t');

  let sql;
  let cteSql = '';
  if (runKeys) {
    const cte = tonKhoCte(q, asOf);
    cteSql = cte.baseCte;
    p.push(...cte.p);
  } else if (q.kho && q.kho !== 'All') {
    wTon += ` AND t.kho = ${pushKho(p, q.kho)}`;
  }

  if (runKeys) {
    sql = `
      ${bumpSqlParams(cteSql, 2)},
      keys AS (SELECT spu_key, kho FROM filtered)
      SELECT
        coalesce(sum(s.begin_qty) FILTER (WHERE s.ngay = s.dau_ngay), 0)::float AS ton_dau_ky,
        coalesce(sum(s.import_qty), 0)::float AS nhap_trong_ky,
        coalesce(sum(s.sell_export_qty), 0)::float AS xuat_trong_ky
      FROM (
        SELECT t.ngay, t.begin_qty, t.import_qty, t.sell_export_qty,
               min(t.ngay) OVER () AS dau_ngay
        FROM ${fq('fact_ton_kho_moi_nhat')} t
        INNER JOIN keys k ON k.spu_key = t.spu_key AND k.kho = t.kho
        WHERE t.ngay BETWEEN $1::date AND $2::date ${wTon}
      ) s`;
  } else {
    wTon += dimWhere({ ...q, phan_khuc: 'All' }, p, 'd');
    sql = `
      SELECT
        coalesce(sum(s.begin_qty) FILTER (WHERE s.ngay = s.dau_ngay), 0)::float AS ton_dau_ky,
        coalesce(sum(s.import_qty), 0)::float AS nhap_trong_ky,
        coalesce(sum(s.sell_export_qty), 0)::float AS xuat_trong_ky
      FROM (
        SELECT t.ngay, t.begin_qty, t.import_qty, t.sell_export_qty,
               min(t.ngay) OVER () AS dau_ngay
        FROM ${fq('fact_ton_kho_moi_nhat')} t
        JOIN ${fq('dim_spu')} d ON d.spu_key = t.spu_key
        WHERE t.ngay BETWEEN $1::date AND $2::date ${wTon}
          AND coalesce(d.loai_ma,'') <> 'Hộp/Phụ kiện'
      ) s`;
  }

  const row = (await dbQuery(sql, p)).rows[0] || {};
  return {
    ton_dau_ky: Number(row.ton_dau_ky) || 0,
    nhap_trong_ky: Number(row.nhap_trong_ky) || 0,
    xuat_trong_ky: Number(row.xuat_trong_ky) || 0,
  };
}

/**
 * Global: «Có thể bán» của Pancake theo SPU × kho (bảng fact_co_the_ban, mỗi ngày 1 bản).
 * Có bản đúng ngày tồn cuối kỳ thì dùng; không thì dùng bản mới nhất — FE luôn ghi rõ ngày giờ lấy.
 * Trả null nếu là VN hoặc chưa có dữ liệu.
 */
async function tonKhoCoTheBan(q, asOf) {
  if (currentSchema() !== 'global' || !asOf) return null;
  const snap = (
    await dbQuery(
      `SELECT ngay::text AS ngay, to_char(max(lay_luc) AT TIME ZONE 'Asia/Ho_Chi_Minh', 'HH24:MI DD/MM') AS luc
       FROM ${fq('fact_co_the_ban')} GROUP BY ngay ORDER BY (ngay = $1::date) DESC, ngay DESC LIMIT 1`,
      [asOf]
    ).catch(() => ({ rows: [] }))
  ).rows[0];
  if (!snap) return null;
  const { p, baseCte } = tonKhoCte({ ...q, phan_khuc: 'All' }, asOf);
  const pNgay = pushParams(p, snap.ngay);
  let w = sqlTonKhoScope('c');
  if (q.kho && q.kho !== 'All') w += ` AND c.kho = ${pushKho(p, q.kho)}`;
  w += dimWhere({ ...q, phan_khuc: 'All' }, p, 'd');
  // Mã đang bán mà chưa có trong dim_spu vẫn hiện (nhãn «Chưa có danh mục»), trừ hộp HK/H0.
  w += ` AND ((d.spu_key IS NULL AND c.spu_key !~* '^(HK|H0)') OR (true ${sqlTonKhoDimIn('d', 'c', { q })}))`;
  const wPk = q.phan_khuc && q.phan_khuc !== 'All' ? ` WHERE x.phan_khuc = ${pushMuc(p, q.phan_khuc)}` : '';
  const rows = (
    await dbQuery(
      `${baseCte},
      ctb AS (
        SELECT c.spu_key, c.kho, d.spunew, coalesce(d.ten_san_pham, max(c.ten_pos)) AS ten_san_pham,
               (d.spu_key IS NULL) AS thieu_dm,
               sum(c.ton_thuc_te)::float AS ton_pos, sum(c.co_the_ban)::float AS co_the_ban, sum(c.khach_cho)::float AS khach_cho
        FROM ${fq('fact_co_the_ban')} c
        LEFT JOIN ${fq('dim_spu')} d ON d.spu_key = c.spu_key
        WHERE c.ngay = ${pNgay}::date ${w}
        GROUP BY c.spu_key, c.kho, d.spunew, d.ten_san_pham, d.spu_key
      ),
      po AS (
        SELECT spu_key, sum(so_luong_con_thieu)::float AS dang_ve
        FROM ${fq('fact_po_moi_nhat')} WHERE coalesce(so_luong_con_thieu, 0) > 0 GROUP BY 1
      )
      SELECT * FROM (
        SELECT c.*, (c.ton_pos - c.co_the_ban)::float AS dang_giu,
               CASE WHEN c.thieu_dm THEN NULL ELSE coalesce(m.sl_30, 0) END::float AS sl_30,
               coalesce(po.dang_ve, 0)::float AS dang_ve,
               CASE WHEN c.thieu_dm THEN 'Chưa có danh mục'
                    WHEN ${sqlLaCheTacMoiVe('m.sl_30', 'c.ten_san_pham', 've.ngay_ve')}
                      OR ${sqlLaHangVuaVe('m.sl_30', 'c.ten_san_pham', 've.ngay_co_hang', '$1')} THEN 'Hàng mới' ELSE ${sqlPkFromSlBan('m.sl_30', 'c.ten_san_pham', { kho: 'c.kho' })} END AS phan_khuc
        FROM ctb c
        LEFT JOIN metric m ON m.spu_key = c.spu_key AND m.kho = ${sqlNhomKho('c.kho')}
        LEFT JOIN ve_kho ve ON ve.spu_key = c.spu_key AND ve.kho = ${sqlNhomKho('c.kho')}
        LEFT JOIN po ON po.spu_key = c.spu_key
      ) x ${wPk}
      ORDER BY x.khach_cho DESC, x.co_the_ban, x.spu_key`,
      p
    )
  ).rows;
  return { ngay: snap.ngay, luc: snap.luc, rows };
}

/** Gắn co_the_ban / khach_cho vào các dòng SPU × kho (không có trên POS = 0). */
function ganCoTheBan(rows, ctb) {
  if (!ctb) return rows;
  const m = new Map(ctb.rows.map((r) => [`${r.kho}|${r.spu_key}`, r]));
  // Dòng gộp hai kho Nhật → cộng «có thể bán» của cả hai.
  for (const r of ctb.rows) {
    if (r.kho !== 'KHO NHẬT BẢN' && r.kho !== 'KHO NHẬT BẢN KHÔNG VAT') continue;
    const k = `${KHO_NHAT_GOP}|${r.spu_key}`;
    const cu = m.get(k) || { co_the_ban: 0, khach_cho: 0 };
    m.set(k, { co_the_ban: cu.co_the_ban + r.co_the_ban, khach_cho: cu.khach_cho + r.khach_cho });
  }
  return rows.map((r) => {
    const x = m.get(`${r.kho}|${r.spu_key}`);
    return { ...r, co_the_ban: x ? x.co_the_ban : 0, khach_cho: x ? x.khach_cho : 0 };
  });
}

async function tonKho(q) {
  const { from, to } = parseRange(q);
  const { prevFrom, prevTo, days, label: compareLabel } = overviewTrendPriorRange(from, to);
  const [asOf, asOfPrevRaw] = await Promise.all([
    tonCuoiKyNgay(from, to, q.kho),
    tonCuoiKyNgay(prevFrom, prevTo, q.kho),
  ]);
  let asOfPrev = asOfPrevRaw;
  let tonCompareMode = asOfPrev ? 'prior_period' : null;
  // Chỉ Global: không có snapshot kỳ trước thì so ngày tồn đầu tiên trong filter.
  if (currentSchema() === 'global' && asOf && !asOfPrev) {
    const pSpan = [from, to];
    let khoSpan = '';
    if (q.kho && q.kho !== 'All') khoSpan = ` AND t.kho = ${pushKho(pSpan, q.kho)}`;
    const span = (
      await dbQuery(
        `SELECT min(t.ngay)::text AS mn, max(t.ngay)::text AS mx
         FROM ${fq('fact_ton_kho_moi_nhat')} t
         WHERE t.ngay BETWEEN $1::date AND $2::date ${khoSpan}`,
        pSpan
      )
    ).rows[0];
    if (span?.mn && span?.mx && span.mn !== span.mx) {
      asOfPrev = span.mn;
      tonCompareMode = 'in_period';
    }
  }
  {
    if (!asOf) {
      return {
        from,
        to,
        prevFrom,
        prevTo,
        days,
        asOf: null,
        asOfPrev: null,
        kpi: {
          sl: 0,
          gt: 0,
          gt_xau: 0,
          pct_gt_xau: 0,
          so_ma_xau: 0,
          sl_truoc: 0,
          gt_truoc: 0,
          gt_xau_truoc: 0,
          so_ma_xau_truoc: 0,
        },
        trend: { gt: { spark: [] }, sl: { spark: [] } },
        byKho: [],
        matrix: [],
        tonXau: [],
        tonXauByKho: [],
      };
    }

    const { p, baseCte } = tonKhoCte(q, asOf);
    const cteOnce = baseCte.replace('filtered AS (', 'filtered AS MATERIALIZED (');
    // Top bán chạy lấy từ số BÁN (không từ tồn) để mã bán chạy đã hết hàng vẫn hiện.
    const wTopBan = dimWhere({ ...q, phan_khuc: 'All' }, p, 'd') + sqlTonKhoDimIn('d', 't', { q });
    const khoTop = currentSchema() === 'vietnam' ? `'${KHO_GOP_VN}'::text` : 'm.kho';
    const tonPackSql = `
        ${cteOnce},
        po AS (
          SELECT po.spu_key, sum(po.so_luong_con_thieu)::float AS dang_ve
          FROM ${fq('fact_po_moi_nhat')} po
          WHERE coalesce(po.so_luong_con_thieu, 0) > 0
          GROUP BY po.spu_key
        )
        SELECT
          (SELECT json_build_object(
             'sl', coalesce(sum(sl),0)::float,
             'gt', coalesce(sum(gt),0)::float
           ) FROM filtered) AS kpi,
          (SELECT json_build_object(
             'so_ma_xau', count(DISTINCT spu_key)::int,
             'sl_xau', coalesce(sum(sl),0)::float,
             'gt_xau', coalesce(sum(gt),0)::float
           ) FROM filtered WHERE phan_khuc = 'Tồn xấu') AS xau,
          (SELECT coalesce(json_agg(to_jsonb(s) ORDER BY s.gt DESC), '[]'::json)
           FROM (
             SELECT kho, sum(sl)::float AS sl, sum(gt)::float AS gt
             FROM filtered GROUP BY kho
           ) s) AS by_kho,
          (SELECT coalesce(json_agg(to_jsonb(s) ORDER BY s.kho, s.phan_khuc), '[]'::json)
           FROM (
             SELECT kho, phan_khuc, sum(sl)::float AS sl, sum(gt)::float AS gt, count(*)::int AS so_ma
             FROM filtered GROUP BY kho, phan_khuc
           ) s) AS matrix,
          (SELECT coalesce(json_agg(to_jsonb(s)), '[]'::json)
           FROM (
             SELECT f.spu_key, f.spunew, f.ten_san_pham, f.phan_khuc, f.chung_loai, f.kho,
                    f.sl, f.gt,
                    coalesce(po.dang_ve, 0)::float AS dang_ve,
                    (f.sl + coalesce(po.dang_ve, 0))::float AS ton_du_kien
             FROM filtered f
             LEFT JOIN po ON po.spu_key = f.spu_key
             WHERE f.phan_khuc = 'Tồn xấu'
             ORDER BY f.gt DESC NULLS LAST, f.sl DESC
             LIMIT 1000
           ) s) AS ton_xau,
          (SELECT coalesce(json_agg(to_jsonb(s)), '[]'::json)
           FROM (
             SELECT m.spu_key, d.spunew, d.ten_san_pham, d.chung_loai, ${khoTop} AS kho,
                    m.sl_30, coalesce(b.sl, 0)::float AS sl, coalesce(b.gt, 0)::float AS gt,
                    coalesce(po.dang_ve, 0)::float AS dang_ve
             FROM metric m
             JOIN ${fq('dim_spu')} d ON d.spu_key = m.spu_key
             LEFT JOIN (
               SELECT spu_key, ${sqlNhomKho('kho')} AS kho, sum(sl) AS sl, sum(gt) AS gt FROM base GROUP BY 1, 2
             ) b ON b.spu_key = m.spu_key AND b.kho = ${khoTop}
             LEFT JOIN po ON po.spu_key = m.spu_key
             WHERE m.sl_30 >= 30 ${wTopBan}
             ORDER BY m.sl_30 DESC, m.spu_key
             LIMIT 100
           ) s) AS top_ban_chay`;

    const [packRes, dailyRes, kpiPrevPack, luongKy, coTheBan] = await Promise.all([
      dbQuery(tonPackSql, p),
      (() => {
        const pDaily = [from, to];
        let wDaily = sqlTonKhoScope('t');
        if (q.kho && q.kho !== 'All') wDaily += ` AND t.kho = ${pushKho(pDaily, q.kho)}`;
        wDaily += dimWhere({ ...q, phan_khuc: 'All' }, pDaily, 'd');
        return dbQuery(
          `
          SELECT t.ngay::text AS ngay,
                 coalesce(sum(t.inventory_value),0)::float AS gt,
                 coalesce(sum(t.inventory_qty),0)::float AS sl
          FROM ${fq('fact_ton_kho_moi_nhat')} t
          JOIN ${fq('dim_spu')} d ON d.spu_key = t.spu_key
          WHERE t.ngay BETWEEN $1::date AND $2::date ${wDaily}
            ${sqlTonKhoDimIn('d', 't', { q, requireInventoryQty: true })}
          GROUP BY t.ngay
          ORDER BY t.ngay`,
          pDaily
        );
      })(),
      asOfPrev
        ? dbQuery(
            `
            ${tonKhoCte(q, asOfPrev).baseCte.replace('filtered AS (', 'filtered AS MATERIALIZED (')}
            SELECT
              (SELECT json_build_object(
                 'sl', coalesce(sum(sl),0)::float,
                 'gt', coalesce(sum(gt),0)::float
               ) FROM filtered) AS kpi,
              (SELECT json_build_object(
                 'so_ma_xau', count(DISTINCT spu_key)::int,
                 'gt_xau', coalesce(sum(gt),0)::float
               ) FROM filtered WHERE phan_khuc = 'Tồn xấu') AS xau`,
            tonKhoCte(q, asOfPrev).p
          ).then((r) => {
            const row = r.rows[0] || {};
            const k = asJsonObj(row.kpi);
            const x = asJsonObj(row.xau);
            return {
              sl: Number(k.sl) || 0,
              gt: Number(k.gt) || 0,
              gt_xau: Number(x.gt_xau) || 0,
              so_ma_xau: Number(x.so_ma_xau) || 0,
            };
          })
        : Promise.resolve({ sl: 0, gt: 0, gt_xau: 0, so_ma_xau: 0 }),
      tonKhoLuongKyDim(q, from, to, asOf),
      tonKhoCoTheBan(q, asOf),
    ]);

    const pack = packRes.rows[0] || {};
    const kpiRow = asJsonObj(pack.kpi);
    const xauRow = asJsonObj(pack.xau);
    const gt = Number(kpiRow.gt) || 0;
    const gtXau = Number(xauRow.gt_xau) || 0;
    const tonXau = ganCoTheBan(asJsonArr(pack.ton_xau), coTheBan);
    const byKho = asJsonArr(pack.by_kho);
    const matrix = asJsonArr(pack.matrix);
    const topBanChay = ganCoTheBan(asJsonArr(pack.top_ban_chay), coTheBan);

    const tonXauByKho = [];
    {
      const map = new Map();
      for (const r of tonXau) {
        const k = r.kho || '—';
        const cur = map.get(k) || { kho: k, so_ma: 0, sl: 0, gt: 0 };
        cur.so_ma += 1;
        cur.sl += Number(r.sl) || 0;
        cur.gt += Number(r.gt) || 0;
        map.set(k, cur);
      }
      tonXauByKho.push(...[...map.values()].sort((a, b) => a.kho.localeCompare(b.kho, 'vi')));
    }

    function shiftYmd(ymd, n) {
      const d = new Date(`${ymd}T12:00:00+07:00`);
      d.setDate(d.getDate() + n);
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      return `${y}-${m}-${day}`;
    }
    function sparkSeries(rows, key) {
      const byDay = new Map((rows || []).map((r) => [r.ngay, Number(r[key]) || 0]));
      const spark = [];
      // Bỏ ngày chưa có tồn (vd. hôm nay chưa kéo) — không vẽ thành 0.
      for (let day = from; day <= to; day = shiftYmd(day, 1)) {
        if (byDay.has(day)) spark.push(byDay.get(day));
      }
      return spark;
    }
    const daily = dailyRes.rows || [];

    return {
      from,
      to,
      prevFrom,
      prevTo,
      days,
      compare_label: compareLabel,
      asOf,
      asOfPrev,
      ton_compare_mode: tonCompareMode,
      kpi: {
        sl: Number(kpiRow.sl) || 0,
        gt,
        gt_xau: gtXau,
        pct_gt_xau: gt > 0 ? gtXau / gt : 0,
        so_ma_xau: Number(xauRow.so_ma_xau) || 0,
        sl_xau: Number(xauRow.sl_xau) || 0,
        sl_truoc: kpiPrevPack.sl,
        gt_truoc: kpiPrevPack.gt,
        gt_xau_truoc: kpiPrevPack.gt_xau,
        so_ma_xau_truoc: kpiPrevPack.so_ma_xau,
        ...(luongKy || {}),
      },
      trend: {
        gt: { spark: sparkSeries(daily, 'gt') },
        sl: { spark: sparkSeries(daily, 'sl') },
      },
      byKho,
      matrix,
      tonXau,
      topBanChay,
      coTheBan,
      gop_kho: currentSchema() === 'vietnam',
      tonXauByKho,
    };
  }
}

/**
 * Doanh thu và số đơn chốt / xuất / thành công trong khoảng ngày, cho báo cáo hằng ngày.
 * Cùng câu tính với các ô ở Tổng quan và Phễu doanh thu (theo ngày phát sinh) nhưng không qua cache.
 */
async function revenueTotals(from, to) {
  const p = [from, to];
  const closedAmountSql = overviewDtChotKpiFromOrders({}) ? sqlOverviewDtChotOrderAgg({}, p) : sqlOverviewDtChotFactAgg({}, p).sql;
  const orders = `FROM ${fq('fact_don_hang_moi_nhat')} o`;
  const [closedAmount, closedOrders, shipped, delivered] = await Promise.all([
    dbQuery(closedAmountSql, p),
    dbQuery(
      `SELECT count(*) FILTER (WHERE o.dem_don)::int AS orders ${orders}
       WHERE o.ngay BETWEEN $1::date AND $2::date AND ${sqlDonKhongChiHop('o')}`,
      p
    ),
    dbQuery(
      `SELECT coalesce(sum(${tienXuat(sqlOrderDtClean('o'))}),0)::float AS amount, count(*)::int AS orders
       ${orders} ${sqlJoinOrderDtClean('o')}
       WHERE ${sqlXuatKyPred('o')} AND ${sqlDonKhongChiHop('o')}`,
      p
    ),
    dbQuery(
      `SELECT coalesce(sum(${tienTc(sqlOrderDtClean('o'))}),0)::float AS amount, count(*) FILTER (WHERE ${sqlDemTc('o')})::int AS orders
       ${orders} ${sqlJoinOrderDtClean('o')}
       WHERE ${sqlTcPred('o')} AND ${sqlDonKhongChiHop('o')}`,
      p
    ),
  ]);
  return {
    closed: { amount: Number(closedAmount.rows[0]?.dt) || 0, orders: closedOrders.rows[0]?.orders || 0 },
    shipped: shipped.rows[0],
    delivered: delivered.rows[0],
  };
}

/** Tồn xấu tại ngày tồn gần nhất ≤ `day`, cùng câu tính với trang Tồn kho cuối kỳ. Global: hai kho Nhật là một dòng. */
async function badStockAt(day) {
  const stockDate = await tonCuoiKyNgay(day, day);
  if (!stockDate) return null;
  const { p, baseCte } = tonKhoCte({}, stockDate);
  const { rows } = await dbQuery(
    `${baseCte}
      SELECT spu_key, spunew, ten_san_pham, ${sqlNhomKho('kho')} AS warehouse, phan_khuc = 'Tồn xấu' AS is_bad,
             ${sqlTuoiMaDays('ten_san_pham')} AS window_days, sum(sl)::float AS qty, sum(gt)::float AS value
      FROM filtered GROUP BY 1, 2, 3, 4, 5`,
    p
  );
  const items = rows.filter((r) => r.is_bad).sort((a, b) => b.value - a.value);
  const sumValue = (list) => list.reduce((s, r) => s + (r.value || 0), 0);
  return { stockDate, badValue: sumValue(items), totalValue: sumValue(rows), items };
}

/**
 * Lịch sử của các mã vừa vào tồn xấu, để biết vì sao: lần bán cuối, tồn tại ngày `previousDate`, từng có hàng trước đó chưa.
 * Trả Map theo «kho|spu_key»; Việt Nam, Đồ da gộp mọi kho nên phần kho để trống.
 */
async function badStockHistory(spuKeys, stockDate, previousDate) {
  const warehouse = (col) => (currentSchema() === 'vietnam' ? "''::text" : sqlNhomKho(col));
  const [sales, stock] = await Promise.all([
    dbQuery(
      `SELECT f.spu_key, ${warehouse('f.kho')} AS warehouse, max(f.ngay)::text AS last_sold
       FROM ${fq('fact_doanh_thu_moi_nhat')} f
       WHERE f.spu_key = ANY($1::text[]) AND f.ngay <= $2::date AND f.so_luong > 0
       GROUP BY 1, 2`,
      [spuKeys, stockDate]
    ),
    dbQuery(
      `SELECT t.spu_key, ${warehouse('t.kho')} AS warehouse,
              coalesce(sum(t.inventory_qty) FILTER (WHERE t.ngay = $3::date), 0)::float AS previous_qty
       FROM ${fq('fact_ton_kho_moi_nhat')} t
       WHERE t.spu_key = ANY($1::text[]) AND t.ngay < $2::date AND coalesce(t.inventory_qty, 0) <> 0 ${sqlTonKhoScope('t')}
       GROUP BY 1, 2`,
      [spuKeys, stockDate, previousDate]
    ),
  ]);
  const history = new Map();
  const entry = (r) => {
    const key = `${r.warehouse}|${r.spu_key}`;
    if (!history.has(key)) history.set(key, { lastSold: null, previousQty: 0, stockedBefore: false });
    return history.get(key);
  };
  for (const r of sales.rows) entry(r).lastSold = r.last_sold;
  for (const r of stock.rows) Object.assign(entry(r), { previousQty: r.previous_qty, stockedBefore: true });
  return history;
}

/** Chi tiết SPU theo kho + phân khúc tính (SL 30n) — bấm ô matrix. */
async function tonKhoChiTiet(q) {
  const { from, to } = parseRange(q);
  // VN gộp kho: ô bấm mang nhãn «Tất cả kho» → kho lọc thật nằm ở kho_loc (nếu có).
  const gop = currentSchema() === 'vietnam';
  const kho = gop ? KHO_GOP_VN : String(q.kho || '').trim();
  const khoLoc = gop ? String(q.kho_loc || 'All').trim() : kho;
  const pk = String(q.phan_khuc || '').trim();
  if (!kho || kho === 'All' || !pk || pk === 'All') {
    return { from, to, kho, phan_khuc: pk, rows: [] };
  }
  return withDb(async (c) => {
    const asOf = await tonCuoiKyNgay(from, to, khoLoc);
    if (!asOf) return { from, to, asOf: null, kho, phan_khuc: pk, rows: [] };

    const qCell = { ...q, kho: khoLoc, phan_khuc: 'All' };
    const { p, baseCte } = tonKhoCte(qCell, asOf);
    const pPk = pushParams(p, pk);

    const rows = (
      await c.query(
        `
        ${baseCte},
        po AS (
          SELECT po.spu_key, sum(po.so_luong_con_thieu)::float AS dang_ve
          FROM ${fq('fact_po_moi_nhat')} po
          WHERE coalesce(po.so_luong_con_thieu, 0) > 0
          GROUP BY po.spu_key
        )
        SELECT f.spu_key, f.spunew, f.ten_san_pham, f.phan_khuc, f.chung_loai, f.kho, f.sl, f.gt, f.sl_30,
               coalesce(po.dang_ve, 0)::float AS dang_ve,
               (f.sl + coalesce(po.dang_ve, 0))::float AS ton_du_kien
        FROM filtered f
        LEFT JOIN po ON po.spu_key = f.spu_key
        WHERE f.kho = ${pushKho(p, kho)}
          AND f.phan_khuc = ${pPk}
        ORDER BY f.gt DESC NULLS LAST, f.sl DESC
        LIMIT 1000`,
        p
      )
    ).rows;

    const coTheBan = await tonKhoCoTheBan(qCell, asOf);
    return {
      from,
      to,
      asOf,
      kho,
      phan_khuc: pk,
      so_ma: rows.length,
      rows: ganCoTheBan(rows, coTheBan),
    };
  });
}

async function hangDangVe(q) {
  const { to } = parseRange(q);
  return withDb(async (c) => {
    const p = [];
    let where = dimWhere(q, p, 'd');
    if (q.spu && q.spu !== 'All') {
      where += ` AND upper(po.spu_key) = ${pushParams(p, String(q.spu).toUpperCase())}`;
    }
    if (q.flag_eta && q.flag_eta !== 'All') {
      if (q.flag_eta === 'Quá hạn') where += ` AND po.han_giao < CURRENT_DATE`;
      else if (q.flag_eta === 'Sắp đến hạn') {
        where += ` AND po.han_giao >= CURRENT_DATE AND po.han_giao <= CURRENT_DATE + 7`;
      } else if (q.flag_eta === 'Còn hạn') where += ` AND po.han_giao > CURRENT_DATE + 7`;
      else if (q.flag_eta === 'Chưa có hạn') where += ` AND po.han_giao IS NULL`;
    }

    // 4 query dưới đây độc lập (cùng đọc fact_po_moi_nhat, p đã dựng xong) →
    // chạy song song 1 lớp round-trip thay vì 4 lớp nối tiếp.
    const qKpi = c.query(
      `
      SELECT count(DISTINCT po.ma_po)::int AS so_po,
             coalesce(sum(po.so_luong_con_thieu),0)::float AS dang_ve,
             coalesce(sum(po.so_luong_con_thieu) FILTER (WHERE po.han_giao < CURRENT_DATE),0)::float AS qua_han,
             coalesce(sum(po.so_luong_con_thieu) FILTER (
               WHERE po.han_giao >= CURRENT_DATE AND po.han_giao <= CURRENT_DATE + 7),0)::float AS sap_han,
             coalesce(sum(po.so_luong_con_thieu) FILTER (WHERE po.han_giao > CURRENT_DATE + 7),0)::float AS con_han,
             coalesce(sum(po.so_luong_con_thieu) FILTER (WHERE po.han_giao IS NULL),0)::float AS chua_han
      FROM ${fq('fact_po_moi_nhat')} po
      LEFT JOIN ${fq('dim_spu')} d ON d.spu_key = po.spu_key
      WHERE coalesce(po.so_luong_con_thieu,0) > 0 ${where}`,
      p
    );

    // Lead time NCC — quét cả bảng, không có tham số; lỗi thì bỏ qua (null).
    const qNcc = c
      .query(
        `
          SELECT
            avg(
              CASE WHEN po.ngay_dat IS NOT NULL AND po.han_giao IS NOT NULL
                   THEN (po.han_giao - po.ngay_dat)
                   ELSE NULL END
            )::float AS lead_time_tb,
            CASE WHEN sum(coalesce(po.so_luong_dat,0))=0 THEN NULL
                 ELSE sum(coalesce(po.so_luong_da_nhan,0))::float
                      / nullif(sum(coalesce(po.so_luong_dat,0)),0)::float END AS ty_le_nhan
          FROM ${fq('fact_po_moi_nhat')} po
          WHERE coalesce(po.so_luong_dat,0) > 0`
      )
      .catch(() => ({ rows: [{}] }));

    const qBySpu = c.query(
      `
      SELECT po.spu_key, coalesce(d.ten_san_pham, po.spu_key) AS ten,
             sum(po.so_luong_con_thieu)::float AS sl
      FROM ${fq('fact_po_moi_nhat')} po
      LEFT JOIN ${fq('dim_spu')} d ON d.spu_key = po.spu_key
      WHERE coalesce(po.so_luong_con_thieu,0) > 0 ${where}
      GROUP BY po.spu_key, coalesce(d.ten_san_pham, po.spu_key)
      ORDER BY sl DESC LIMIT 15`,
      p
    );

    const qRows = c.query(
      `
      SELECT po.ma_po, po.spu_key, po.sku, po.nha_cung_cap,
             po.han_giao::text AS han_giao,
             po.so_luong_con_thieu::float AS dang_ve,
             d.phan_khuc,
             CASE
               WHEN po.han_giao IS NULL THEN 'Chưa có hạn'
               WHEN po.han_giao < CURRENT_DATE THEN 'Quá hạn'
               WHEN po.han_giao <= CURRENT_DATE + 7 THEN 'Sắp đến hạn'
               ELSE 'Còn hạn'
             END AS flag_eta
      FROM ${fq('fact_po_moi_nhat')} po
      LEFT JOIN ${fq('dim_spu')} d ON d.spu_key = po.spu_key
      WHERE coalesce(po.so_luong_con_thieu,0) > 0 ${where}
      ORDER BY
        CASE
          WHEN po.han_giao < CURRENT_DATE THEN 0
          WHEN po.han_giao <= CURRENT_DATE + 7 THEN 1
          ELSE 2
        END,
        po.han_giao,
        po.so_luong_con_thieu DESC
      LIMIT 300`,
      p
    );

    const [kpiRes, nccRes, bySpuRes, rowsRes] = await Promise.all([qKpi, qNcc, qBySpu, qRows]);
    const kpi = kpiRes.rows[0];
    const ncc = nccRes.rows[0] || {};
    Object.assign(kpi, {
      lead_time_tb: ncc?.lead_time_tb ?? null,
      ty_le_nhan: ncc?.ty_le_nhan ?? null,
    });
    const bySpu = bySpuRes.rows;
    const rows = rowsRes.rows;

    return { asOf: to, kpi, bySpu, rows };
  });
}

/**
 * Hành động tuần này — chốt phân khúc theo 3 kỳ (1 / 15 / cuối tháng),
 * rồi theo dõi realtime sau ngày chốt (DT/SL sau chốt + tồn hiện tại).
 */
async function hanhDong(q) {
  const { from, to } = parseRange(q);
  return withDb(async (c) => {
    const emptyPack = () => ({
      rows: [],
      total: { so_ma: 0, ton_sl: 0, ton_gt: 0, dt: 0, sl_ban: 0, dang_ve: 0 },
      byKho: [],
    });

    const asOf = await tonCuoiKyNgay(from, to, q.kho);
    if (!asOf) {
      return {
        asOf,
        from,
        to,
        ky: null,
        banChay: emptyPack(),
        tonXau: emptyPack(),
        banCham: emptyPack(),
        note: 'Chưa có tồn kho trong khoảng ngày đã chọn.',
      };
    }
    // Phân khúc tính lùi từ ngày tồn cuối bộ lọc, cùng quy tắc trang Tồn kho cuối kỳ (chốt 29/12/2026: bỏ kỳ chốt ở trang này).
    const tuNgay30 = (
      await c.query(
        `SELECT (${currentSchema() === 'vietnam' ? `$1::date - ${PHAN_KHUC_BAN_NGAY}` : "$1::date - INTERVAL '1 month'"})::date::text AS d`,
        [asOf]
      )
    ).rows[0].d;

    // $1 from (lọc đơn/DT), $2 to (lọc đơn/DT), $3 asOf (tồn + mốc phân khúc)
    const p = [from, to, asOf];
    let khoSqlT = '';
    let khoSqlF = '';
    let khoSqlBan = ''; // xét bán được: hai kho Nhật tính chung
    if (q.kho && q.kho !== 'All') {
      const kp = pushParams(p, q.kho);
      khoSqlT = ` AND t.kho = ${sqlGiaTriKho(kp, q.kho)}`;
      khoSqlF = ` AND f.kho = ${sqlGiaTriKho(kp, q.kho)}`;
      khoSqlBan = ` AND ${sqlThuocNhomKho('f.kho', kp, q.kho)}`;
    }
    const extra = [];
    if (q.phan_nhom && q.phan_nhom !== 'All') {
      extra.push(`AND d.chung_loai = ${pushMuc(p, q.phan_nhom)}`);
    }
    if (q.phan_khuc && q.phan_khuc !== 'All') {
      extra.push(`AND pk.phan_khuc = ${pushMuc(p, q.phan_khuc)}`);
    }
    const extraSql = extra.join(' ');

    const gopKho = currentSchema() === 'vietnam';
    const loaiTru = (alias) =>
      gopKho
        ? ` AND NOT EXISTS (SELECT 1 FROM ${fq('kho_loai_tru')} x WHERE x.kho = ${alias}.kho)`
        : '';
    const pkKhoExpr = gopKho
      ? `CASE WHEN ${sqlSpuLaCheTac('d.ten_san_pham')} AND coalesce(m.co_kho_che_tac, false) THEN 'chế tác' ELSE NULL END`
      : 'coalesce(ton.kho, m.kho)';
    const rows = (
      await c.query(
        `
      WITH metric_chot AS (
        SELECT f.spu_key, ${gopKho ? '' : `${sqlNhomKho('f.kho')} AS kho,`}
               ${sqlSumSlInPkWindow('f.so_luong', 'f.ngay', '$3', 'd.ten_san_pham', 'f.kho')} AS sl_30,
               ${sqlSumSlInPkWindow('f.don_chot', 'f.ngay', '$3', 'd.ten_san_pham', 'f.kho')} AS don_30
               ${gopKho ? `, bool_or(${sqlKhoCheTac('f.kho')}) AS co_kho_che_tac` : ''}
        FROM ${fq('fact_doanh_thu_moi_nhat')} f
        JOIN ${fq('dim_spu')} d ON d.spu_key = f.spu_key
        WHERE ${sqlMetricBanOuterWhere('f.ngay', '$3')}
          ${gopKho ? '' : khoSqlBan}
          ${sqlTonKhoScope('f')}
          ${loaiTru('f')}
        GROUP BY f.spu_key${gopKho ? '' : `, ${sqlNhomKho('f.kho')}`}
      ),
      ton AS (
        SELECT t.spu_key, ${gopKho ? 'NULL::text AS kho' : `${sqlNhomKho('t.kho')} AS kho`},
               sum(t.inventory_qty)::float AS ton_sl,
               sum(t.inventory_value)::float AS ton_gt
        FROM ${fq('fact_ton_kho_moi_nhat')} t
        WHERE t.ngay = $3::date ${khoSqlT}
          ${sqlTonKhoScope('t')}
          ${loaiTru('t')}
        GROUP BY t.spu_key${gopKho ? '' : `, ${sqlNhomKho('t.kho')}`}
        HAVING sum(t.inventory_qty) <> 0
      ),
      pk AS (
        SELECT d.spu_key, d.ten_san_pham, d.chung_loai,
               ${gopKho ? 'NULL::text AS kho' : 'coalesce(ton.kho, m.kho) AS kho'},
               ${pkKhoExpr} AS kho_che_tac,
               coalesce(m.sl_30, 0)::float AS sl_30,
               coalesce(m.don_30, 0)::float AS don_30,
               coalesce(ton.ton_sl, 0)::float AS ton_sl,
               coalesce(ton.ton_gt, 0)::float AS ton_gt,
               CASE WHEN ${gopKho ? sqlLaHangMoi('m.sl_30', 'd.ngay_tao_ma', '$3', 'd.ten_san_pham') : sqlLaCheTacMoiVe('m.sl_30', 'd.ten_san_pham', 've.ngay_ve')}
                      OR ${sqlLaHangVuaVe('m.sl_30', 'd.ten_san_pham', 've.ngay_co_hang', '$3')} THEN 'Hàng mới'
                    ELSE ${sqlPkFromSlBan('m.sl_30', 'd.ten_san_pham', { kho: pkKhoExpr })} END AS phan_khuc
        FROM ton
        FULL OUTER JOIN metric_chot m ON m.spu_key = ton.spu_key ${gopKho ? '' : 'AND m.kho = ton.kho'}
        LEFT JOIN ${sqlVeKhoChuaDu60('$3', gopKho)} ve ON ve.spu_key = ton.spu_key${gopKho ? '' : ' AND ve.kho = ton.kho'}
        JOIN ${fq('dim_spu')} d ON d.spu_key = coalesce(ton.spu_key, m.spu_key)
        WHERE (coalesce(ton.ton_sl, 0) <> 0 OR coalesce(m.sl_30, 0) > 0)
          -- Hàng mới / chế tác theo đơn đã bán hết: không cần theo dõi
          AND NOT (coalesce(ton.ton_sl, 0) = 0 AND coalesce(d.phan_khuc, '') = 'Hàng mới')
          ${sqlTonKhoDimIn('d', 'ton', { q })}
      ),
      -- Đơn chốt & DT lấy theo bộ lọc Từ ngày → Đến ngày ($1..$2)
      ban AS (
        SELECT f.spu_key, ${gopKho ? '' : `${sqlNhomKho('f.kho')} AS kho,`}
               sum(f.order_revenue_vnd)::float AS dt,
               sum(f.so_luong)::float AS sl,
               coalesce(sum(f.don_chot), 0)::float AS don
        FROM ${fq('fact_doanh_thu_moi_nhat')} f
        WHERE f.ngay BETWEEN $1::date AND $2::date ${khoSqlF}
          ${sqlTonKhoScope('f')}
          ${loaiTru('f')}
        GROUP BY f.spu_key${gopKho ? '' : `, ${sqlNhomKho('f.kho')}`}
      ),
      po AS (
        SELECT po.spu_key, sum(po.so_luong_con_thieu)::float AS dang_ve
        FROM ${fq('fact_po_moi_nhat')} po
        WHERE coalesce(po.so_luong_con_thieu,0) > 0
        GROUP BY po.spu_key
      )
      SELECT pk.spu_key, pk.ten_san_pham, pk.phan_khuc, pk.kho,
             pk.ton_sl, pk.ton_gt,
             coalesce(ban.dt,0)::float AS dt,
             coalesce(ban.sl,0)::float AS sl_ban,
             coalesce(ban.don,0)::float AS don_ban,
             coalesce(po.dang_ve,0)::float AS dang_ve,
             pk.don_30, pk.sl_30,
             CASE
               WHEN coalesce(pk.sl_30, 0) > 0
                 THEN (pk.ton_sl * (${sqlPhanKhucBanDays('pk.ten_san_pham', 'pk.kho_che_tac')})::float / pk.sl_30)
               ELSE NULL
             END::float AS cover_days,
             CASE
               WHEN coalesce(pk.sl_30, 0) > 0
                 THEN ((pk.ton_sl + coalesce(po.dang_ve, 0)) * (${sqlPhanKhucBanDays('pk.ten_san_pham', 'pk.kho_che_tac')})::float / pk.sl_30)
               ELSE NULL
             END::float AS cover_days_co_ve,
             CASE
               WHEN pk.ton_sl <= 0 THEN 'Thiếu hàng'
               WHEN coalesce(pk.sl_30, 0) <= 0 THEN 'Còn hàng'
               WHEN (pk.ton_sl * (${sqlPhanKhucBanDays('pk.ten_san_pham', 'pk.kho_che_tac')})::float / pk.sl_30) < 7 THEN 'Thiếu hàng'
               WHEN (pk.ton_sl * (${sqlPhanKhucBanDays('pk.ten_san_pham', 'pk.kho_che_tac')})::float / pk.sl_30) < 15 THEN 'Sắp hết hàng'
               ELSE 'Còn hàng'
             END AS canh_bao,
             CASE
               WHEN pk.phan_khuc = 'Bán chạy' THEN 'Ưu tiên nhận/QC/lên kệ'
               WHEN pk.phan_khuc = 'Bán thường' THEN 'Giữ stock — cân nhắc đặt nếu thiếu'
               WHEN pk.phan_khuc = 'Tồn xấu' THEN 'Xả tồn / cắt đặt'
               WHEN pk.phan_khuc = 'Bán chậm' THEN 'Theo dõi — hạn chế nhập'
               ELSE ''
             END AS goi_y
      FROM pk
      LEFT JOIN ban ON ban.spu_key = pk.spu_key ${gopKho ? '' : 'AND ban.kho = pk.kho'}
      LEFT JOIN po ON po.spu_key = pk.spu_key
      JOIN ${fq('dim_spu')} d ON d.spu_key = pk.spu_key
      WHERE pk.phan_khuc IN ('Bán chạy','Bán thường','Tồn xấu','Bán chậm')
        ${extraSql}
      ORDER BY
        CASE pk.phan_khuc
          WHEN 'Bán chạy' THEN 0
          WHEN 'Bán thường' THEN 1
          WHEN 'Tồn xấu' THEN 2
          ELSE 3
        END,
        coalesce(ban.dt, 0) DESC,
        pk.ton_gt DESC`,
        p
      )
    ).rows;

    const sum = (arr, key) => arr.reduce((s, r) => s + (Number(r[key]) || 0), 0);
    const byKho = (list) => {
      const map = new Map();
      for (const r of list) {
        const k = r.kho || '—';
        const cur = map.get(k) || { kho: k, so_ma: 0, ton_sl: 0, ton_gt: 0, dt: 0, sl_ban: 0 };
        cur.so_ma += 1;
        cur.ton_sl += Number(r.ton_sl) || 0;
        cur.ton_gt += Number(r.ton_gt) || 0;
        cur.dt += Number(r.dt) || 0;
        cur.sl_ban += Number(r.sl_ban) || 0;
        map.set(k, cur);
      }
      return [...map.values()].sort((a, b) => a.kho.localeCompare(b.kho, 'vi'));
    };
    const pack = (list) => ({
      rows: list, // đủ mã để đếm đã đặt / chưa đặt
      total: {
        so_ma: list.length,
        ton_sl: sum(list, 'ton_sl'),
        ton_gt: sum(list, 'ton_gt'),
        dt: sum(list, 'dt'),
        sl_ban: sum(list, 'sl_ban'),
        don_ban: sum(list, 'don_ban'),
        dang_ve: sum(list, 'dang_ve'),
      },
      byKho: byKho(list),
    });

    const uuTien = rows
      .filter((r) => r.phan_khuc === 'Bán chạy' || r.phan_khuc === 'Bán thường')
      .sort((a, b) => (Number(b.dt) || 0) - (Number(a.dt) || 0) || (Number(b.sl_30) || 0) - (Number(a.sl_30) || 0));

    return {
      asOf,
      from,
      to,
      ky: { tu_ngay_30: tuNgay30, den_ngay_30: asOf },
      note: gopKho
        ? `Phân khúc theo SL bán gộp mọi kho còn lại (trừ hết kho trong kho_loai_tru) (${tuNgay30}→${asOf}). Đơn chốt & DT theo bộ lọc ${from}→${to}. Tồn = ${asOf}.`
        : `Phân khúc theo SL 30n TỪNG KHO (${tuNgay30}→${asOf}). Hai kho Nhật tính chung, Thái tách riêng — bán Nhật không gỡ tồn xấu Thái. Đơn chốt & DT theo bộ lọc ${from}→${to}. Tồn = ${asOf}.`,
      banChay: pack(uuTien),
      tonXau: pack(rows.filter((r) => r.phan_khuc === 'Tồn xấu')),
      banCham: pack(rows.filter((r) => r.phan_khuc === 'Bán chậm')),
    };
  });
}

async function spuCheck(q) {
  const key = String(q.key || q.spu || '')
    .trim()
    .toUpperCase();
  if (!key) return { key: '', found: false };
  const { from, to } = parseRange(q);
  return withDb(async (c) => {
    const r = (
      await c.query(
        `
      SELECT spu_key, ten_san_pham, loai_ma, phan_khuc, chung_loai, chung_loai_pos,
             ma_cu_moi, spunew, spu_goc,
             don_30_ngay::float AS don_30_ngay,
             sl_30_ngay::float AS sl_30_ngay,
             ngay_chot_phan_khuc::text AS ngay_chot_phan_khuc,
             trong_danh_muc, coalesce(active, true) AS active
      FROM ${fq('dim_spu')}
      WHERE upper(spu_key) = $1
         OR upper(spu_key) LIKE $1 || '%'
         OR upper(coalesce(spu_goc,'')) LIKE '%' || $1 || '%'
         OR upper(coalesce(spunew,'')) LIKE '%' || $1 || '%'
      ORDER BY CASE WHEN upper(spu_key)=$1 THEN 0 WHEN upper(spu_key) LIKE $1 || '%' THEN 1 ELSE 2 END,
               spu_key
      LIMIT 8`,
        [key]
      )
    ).rows;
    if (!r.length) return { key, found: false, from, to, rows: [] };

    const keys = r.map((x) => x.spu_key);
    const ban = (
      await c.query(
        `
        SELECT f.spu_key, f.kho,
               sum(f.order_revenue_vnd)::float AS dt,
               sum(f.so_luong)::float AS sl,
               sum(f.don_chot)::float AS don
        FROM ${currentSchema() === 'global' ? SQL_DT_CHOT_GLOBAL : fq('fact_doanh_thu_moi_nhat')} f
        WHERE f.spu_key = ANY($1::text[])
          AND f.ngay BETWEEN $2::date AND $3::date
        GROUP BY f.spu_key, f.kho
        ORDER BY f.spu_key, dt DESC NULLS LAST`,
        [keys, from, to]
      )
    ).rows;

    const asOf = await tonCuoiKyNgay(from, to, q.kho);
    let ton = [];
    if (asOf) {
      ton = (
        await c.query(
          `
          SELECT t.spu_key, t.kho,
                 sum(t.inventory_qty)::float AS ton_sl,
                 sum(t.inventory_value)::float AS ton_gt
          FROM ${fq('fact_ton_kho_moi_nhat')} t
          WHERE t.spu_key = ANY($1::text[]) AND t.ngay = $2::date
          GROUP BY t.spu_key, t.kho
          HAVING sum(t.inventory_qty) <> 0
          ORDER BY t.spu_key, ton_sl DESC`,
          [keys, asOf]
        )
      ).rows;
    }

    let po = [];
    try {
      po = (
        await c.query(
          `
          SELECT po.spu_key,
                 sum(po.so_luong_con_thieu)::float AS dang_ve,
                 count(DISTINCT po.ma_po)::int AS so_po
          FROM ${fq('fact_po_moi_nhat')} po
          WHERE po.spu_key = ANY($1::text[])
            AND coalesce(po.so_luong_con_thieu,0) > 0
          GROUP BY po.spu_key`,
          [keys]
        )
      ).rows;
    } catch (_) {
      po = [];
    }

    const daily = (
      await c.query(
        `
        SELECT f.spu_key, f.ngay::text AS ngay,
               sum(f.order_revenue_vnd)::float AS dt,
               sum(f.so_luong)::float AS sl,
               sum(f.don_chot)::float AS don
        FROM ${currentSchema() === 'global' ? SQL_DT_CHOT_GLOBAL : fq('fact_doanh_thu_moi_nhat')} f
        WHERE f.spu_key = ANY($1::text[])
          AND f.ngay BETWEEN $2::date AND $3::date
        GROUP BY f.spu_key, f.ngay
        ORDER BY f.spu_key, f.ngay`,
        [keys, from, to]
      )
    ).rows;

    const rows = r.map((x) => {
      const banSp = ban.filter((b) => b.spu_key === x.spu_key);
      const tonSp = ton.filter((t) => t.spu_key === x.spu_key);
      const poSp = po.find((p) => p.spu_key === x.spu_key);
      const daySp = daily.filter((d) => d.spu_key === x.spu_key);
      return {
        ...x,
        ma_cu_moi: x.ma_cu_moi || 'Mã cũ',
        tinh_vao_tong:
          !['Mã trung gian', 'Dịch vụ/Đặt hàng'].includes(x.phan_khuc || '') &&
          !isBoThuCong(x.spu_key),
        bo_thu_cong: isBoThuCong(x.spu_key),
        ky: {
          from,
          to,
          dt: banSp.reduce((s, b) => s + (b.dt || 0), 0),
          sl: banSp.reduce((s, b) => s + (b.sl || 0), 0),
          don: banSp.reduce((s, b) => s + (b.don || 0), 0),
          by_kho: banSp,
        },
        ton: {
          as_of: asOf,
          sl: tonSp.reduce((s, t) => s + (t.ton_sl || 0), 0),
          gt: tonSp.reduce((s, t) => s + (t.ton_gt || 0), 0),
          by_kho: tonSp,
        },
        daily: daySp,
        dang_ve: poSp ? poSp.dang_ve : 0,
        so_po: poSp ? poSp.so_po : 0,
      };
    });
    return { key, found: true, from, to, asOf, rows };
  });
}

/** Danh sách SPU theo 1 phân khúc (click Hàng mới / Bán chậm… trên Overview). */
async function spuByPhanKhuc(q) {
  const pk = String(q.phan_khuc || '').trim();
  if (!pk || pk === 'All') return { phan_khuc: pk, rows: [] };
  const { from, to } = parseRange(q);
  return withDb(async (c) => {
    const asOf = await tonCuoiKyNgay(from, to, q.kho);
    const p = [];
    // Không lặp filter PK trong dimWhere — đã lọc ở WHERE = pk.
    const qNoPk = { ...q, phan_khuc: 'All' };
    const dim = dimWhere(qNoPk, p, 'd');
    const active = spuActiveTrongKy(p, from, to, 'd', q.kho, asOf);
    const boKeys = SPU_BO_THU_CONG.map((k) => k.toUpperCase());
    const boIn = sqlInList(p, boKeys);
    const notBo = boIn ? `AND upper(d.spu_key) NOT IN (${boIn})` : '';
    const pPk = pushParams(p, pk);
    const pFrom = pushParams(p, from);
    const pTo = pushParams(p, to);

    let khoTon = '';
    let khoSale = '';
    if (q.kho && q.kho !== 'All') {
      khoTon = `AND t.kho = ${pushKho(p, q.kho)}`;
      khoSale = `AND f.kho = ${pushKho(p, q.kho)}`;
    }
    const pAsOf = asOf ? pushParams(p, asOf) : null;
    const pkExpr = `coalesce(nullif(btrim(d.phan_khuc), ''), '(trống)')`;
    const orderBy =
      pk === '(trống)' ? 'ton DESC, spu_key' : 'dt DESC, sl_30_ngay DESC NULLS LAST, spu_key';

    const rows = (
      await c.query(
        `
      WITH first_import AS (
        SELECT spu_key, min(ngay) FILTER (WHERE coalesce(import_qty, 0) <> 0)::date AS ngay_nhap_dau
        FROM ${fq('fact_ton_kho_moi_nhat')}
        GROUP BY spu_key
      ),
      ton AS (
        SELECT t.spu_key, sum(t.inventory_qty)::float AS ton_sl
        FROM ${fq('fact_ton_kho_moi_nhat')} t
        WHERE ${pAsOf ? `t.ngay = ${pAsOf}::date` : 'false'} ${khoTon}
        GROUP BY t.spu_key
      ),
      sale AS (
        SELECT f.spu_key,
               sum(f.so_luong)::float AS sl,
               sum(f.order_revenue_vnd)::float AS dt
        FROM ${currentSchema() === 'global' ? SQL_DT_CHOT_GLOBAL : fq('fact_doanh_thu_moi_nhat')} f
        WHERE f.ngay BETWEEN ${pFrom}::date AND ${pTo}::date ${khoSale}
        GROUP BY f.spu_key
      ),
      po AS (
        SELECT po.spu_key, sum(po.so_luong_con_thieu)::float AS dang_ve
        FROM ${fq('fact_po_moi_nhat')} po
        WHERE coalesce(po.so_luong_con_thieu, 0) > 0
        GROUP BY po.spu_key
      )
      SELECT d.spu_key,
             d.spunew,
             d.ten_san_pham,
             d.loai_ma,
             d.phan_khuc,
             d.sl_30_ngay::float AS sl_30_ngay,
             d.ngay_tao_ma::text AS ngay_tao_ma,
             d.ngay_chot_phan_khuc::text AS ngay_chot_phan_khuc,
             fi.ngay_nhap_dau::text AS ngay_nhap_dau,
             coalesce(sale.sl, 0)::float AS sl_ban,
             coalesce(sale.dt, 0)::float AS dt,
             coalesce(ton.ton_sl, 0)::float AS ton,
             coalesce(po.dang_ve, 0)::float AS dang_ve,
             (coalesce(ton.ton_sl, 0) + coalesce(po.dang_ve, 0))::float AS ton_du_kien,
             CASE
               WHEN d.phan_khuc = 'Hàng mới'
                    AND fi.ngay_nhap_dau IS NOT NULL
                    AND d.ngay_chot_phan_khuc IS NOT NULL
                    AND fi.ngay_nhap_dau >= GREATEST(
                      d.ngay_chot_phan_khuc - 29,
                      date_trunc('month', d.ngay_chot_phan_khuc)::date
                    )
                 THEN '0 bán + nhập lần đầu trong 30 ngày gần nhất'
               WHEN d.phan_khuc = 'Hàng mới' AND d.ngay_tao_ma > d.ngay_chot_phan_khuc - 61
                 THEN '0 bán + ngày tạo mã trong 30 ngày gần nhất'
               WHEN d.phan_khuc = 'Hàng mới'
                 THEN '0 bán, hàng vào kho chưa đủ ngày xét tồn xấu'
               WHEN d.phan_khuc = 'Tồn xấu'
                 THEN '0 bán, không mới nhập/tạo trong 30 ngày'
               WHEN d.phan_khuc = 'Bán chậm'
                 THEN 'SL bán 1–9'
               WHEN d.phan_khuc = 'Bán thường'
                 THEN 'SL bán 10–30'
               WHEN d.phan_khuc = 'Bán chạy'
                 THEN 'SL bán > 30'
               WHEN d.phan_khuc = 'Mã trung gian'
                 THEN 'Mã trung gian (không tính Tổng SPU)'
               WHEN d.phan_khuc = 'Dịch vụ/Đặt hàng'
                 THEN 'Không phải Sản phẩm / dịch vụ đặt hàng'
               WHEN nullif(btrim(d.phan_khuc), '') IS NULL
                 THEN 'Chưa gán phân khúc trên dim (phan_khuc trống)'
               ELSE coalesce(d.phan_khuc, '')
             END AS ly_do
      FROM ${sqlDimPkGlobal(asOf || to)} d
      LEFT JOIN first_import fi ON fi.spu_key = d.spu_key
      LEFT JOIN ton ON ton.spu_key = d.spu_key
      LEFT JOIN sale ON sale.spu_key = d.spu_key
      LEFT JOIN po ON po.spu_key = d.spu_key
      WHERE ${pkExpr} = ${pPk}
        ${dim} ${active} ${notBo}
      ORDER BY ${orderBy}
      LIMIT 500`,
        p
      )
    ).rows;

    return {
      phan_khuc: pk,
      from,
      to,
      as_of: asOf,
      so_ma: rows.length,
      rows,
    };
  });
}

/**
 * Trang Phân tích doanh thu — trả lời: DT vì sao giảm, khách, SP, giá/KM, kênh, NV, NCC.
 * Doanh thu tổng đã loại Dịch vụ/Đặt hàng; Mã trung gian vẫn giữ.
 */
async function phanTichDoanhThu(q) {
  const parsed = parseRange(q);
  const cap = await overviewResolveChotCap(parsed.from, parsed.to);
  const from = cap.from;
  const to = cap.to;
  const coverage = {
    filter_to: cap.requestedTo,
    kpi_to: cap.to,
    don_as_of: cap.donAsOf,
    kpi_partial: cap.partial,
  };
  const { prevFrom, prevTo, days, label: compareLabel } = overviewTrendPriorRange(from, to);
  // ~18 query độc lập — chạy theo lô, không vượt slot pool (DB_MAX_CONCURRENT = 12).
  {
    const ptDtWidth = Math.max(1, Math.min(12, Number(ENV.PT_DT_PARALLEL || 12)));
    const ptDtAll = async (tasks) => {
      const out = [];
      for (let i = 0; i < tasks.length; i += ptDtWidth) {
        const chunk = await Promise.all(tasks.slice(i, i + ptDtWidth).map((fn) => fn()));
        out.push(...chunk);
      }
      return out;
    };
    const p = [from, to];
    const ff = factFilters(q, p, 'f');
    const dim = ensureDimJoin(ff);

    // DT kỳ = đúng DT chốt Overview: VN (không lọc SPU) tính theo đơn, bỏ hủy/hoàn; còn lại theo fact.
    const kpiTheoDon = overviewDtChotKpiFromOrders(q);
    const mkKpiDon = (a, b) => {
      const pp = [a, b];
      return dbQuery(sqlOverviewDtChotOrderAgg(q, pp), pp);
    };
    const mkKpiCur = () => kpiTheoDon ? mkKpiDon(from, to) : dbQuery(
        `
        SELECT coalesce(sum(f.order_revenue_vnd),0)::float AS dt
        FROM ${sqlNguonDtTheoMa(['$1', '$2'], q)} f
        ${dim.join}
        WHERE f.ngay BETWEEN $1::date AND $2::date ${ff.where}
          ${notDichVuDt(dim.dim)}`,
        p
    );

    const pPrev = [prevFrom, prevTo];
    const ffPrev = factFilters(q, pPrev, 'f');
    const dimPrev = ensureDimJoin(ffPrev);
    const mkKpiPrev = () => kpiTheoDon ? mkKpiDon(prevFrom, prevTo) : dbQuery(
        `
        SELECT coalesce(sum(f.order_revenue_vnd),0)::float AS dt
        FROM ${sqlNguonDtTheoMa(['$1', '$2'], q)} f
        ${dimPrev.join}
        WHERE f.ngay BETWEEN $1::date AND $2::date ${ffPrev.where}
          ${notDichVuDt(dimPrev.dim)}`,
        pPrev
    );

    // Số đơn: mọi đơn chốt. Số sản phẩm: bỏ đơn hủy/hoàn.
    function kpiDonSp(fromD, toD) {
      const pd = [fromD, toD];
      let khoD = '';
      if (q.kho && q.kho !== 'All') khoD = ` AND o.kho = ${pushKho(pd, q.kho)}`;
      return dbQuery(
          `
          SELECT count(DISTINCT o.order_id) FILTER (WHERE o.dem_don)::int AS so_don,
                 coalesce(sum(ct.so_luong) FILTER (WHERE o.trang_thai_ten NOT IN ${SQL_EXCL_HUY_HOAN} AND ${sqlSlHangBanPred('ct', 'dsl')}),0)::float AS so_san_pham
          FROM ${fq('fact_don_hang_moi_nhat')} o
          LEFT JOIN ${fq('fact_don_hang_ct_moi_nhat')} ct ON ct.order_id = o.order_id
          LEFT JOIN ${fq('dim_spu')} dsl ON dsl.spu_key = ct.spu_key
          WHERE o.ngay BETWEEN $1::date AND $2::date ${khoD}
            AND ${sqlDonKhongChiHop('o')}`,
          pd
      );
    }
    const mkDonSpCur = () => kpiDonSp(from, to);
    const mkDonSpPrev = () => kpiDonSp(prevFrom, prevTo);

    const rangeParams = q.kho && q.kho !== 'All' ? [from, to, prevFrom, prevTo, q.kho] : [from, to, prevFrom, prevTo];
    const khoF5 = q.kho && q.kho !== 'All' ? ` AND f.kho = ${sqlGiaTriKho('$5', q.kho)}` : '';

    function bridgeDim(expr) {
      return dbQuery(
          `
          WITH cur AS (
            SELECT ${expr} AS key,
                   sum(f.order_revenue_vnd)::float AS dt,
                   sum(f.don_chot)::float AS don
            FROM ${sqlNguonDtTheoMa(['$1', '$2'], q)} f
            LEFT JOIN ${fq('dim_spu')} d ON d.spu_key = f.spu_key
            WHERE f.ngay BETWEEN $1::date AND $2::date ${khoF5}
              ${notDichVuDt('d')}
            GROUP BY 1
          ),
          prev AS (
            SELECT ${expr} AS key,
                   sum(f.order_revenue_vnd)::float AS dt,
                   sum(f.don_chot)::float AS don
            FROM ${sqlNguonDtTheoMa(['$3', '$4'], q)} f
            LEFT JOIN ${fq('dim_spu')} d ON d.spu_key = f.spu_key
            WHERE f.ngay BETWEEN $3::date AND $4::date ${khoF5}
              ${notDichVuDt('d')}
            GROUP BY 1
          )
          SELECT coalesce(c.key, p.key) AS key,
                 coalesce(c.dt,0)::float AS dt,
                 coalesce(p.dt,0)::float AS dt_truoc,
                 (coalesce(c.dt,0)-coalesce(p.dt,0))::float AS delta_dt,
                 coalesce(c.don,0)::float AS don,
                 coalesce(p.don,0)::float AS don_truoc
          FROM cur c
          FULL OUTER JOIN prev p ON p.key = c.key
          ORDER BY delta_dt ASC
          LIMIT 12`,
          rangeParams
      );
    }

    // VN: phân bổ DT chốt của đơn (tong_sau_giam, bỏ hủy/hoàn) xuống dòng theo giá trị dòng —
    // tổng các bảng = ô «Doanh thu kỳ». Global giữ fact_doanh_thu (đã khớp KPI).
    const odcLine = ODC_LINE_REV;
    function bridgeDimDon(expr) {
      const one = (pa, pb) => `
            SELECT ${expr} AS key,
                   CASE WHEN coalesce(_odc.rev_all,0) > 0
                        THEN ${sqlTienGoc('o')} * (${odcLine} / _odc.rev_all) ELSE 0 END AS amt,
                   o.order_id, o.dem_don
            FROM ${fq('fact_don_hang_moi_nhat')} o
            ${sqlJoinOrderDtClean('o')}
            JOIN ${fq('fact_don_hang_ct_moi_nhat')} ct ON ct.order_id = o.order_id
            LEFT JOIN ${fq('dim_spu')} d ON d.spu_key = ct.spu_key
            WHERE o.ngay BETWEEN ${pa}::date AND ${pb}::date ${khoF5.replace('f.kho', 'o.kho')}
              AND ${sqlDonKhongChiHop('o')}
              AND coalesce(_odc.rev_all,0) > 0
            UNION ALL
            SELECT '(trống)' AS key, ${sqlTienGoc('o')} AS amt, o.order_id, o.dem_don
            FROM ${fq('fact_don_hang_moi_nhat')} o
            ${sqlJoinOrderDtClean('o')}
            WHERE o.ngay BETWEEN ${pa}::date AND ${pb}::date ${khoF5.replace('f.kho', 'o.kho')}
              AND ${sqlDonKhongChiHop('o')}
              AND coalesce(_odc.rev_all,0) <= 0`;
      return dbQuery(
          `
          WITH cur AS (
            SELECT key, sum(amt)::float AS dt, count(DISTINCT order_id) FILTER (WHERE amt > 0 AND dem_don)::float AS don
            FROM (${one('$1', '$2')}) z GROUP BY 1
          ),
          prev AS (
            SELECT key, sum(amt)::float AS dt, count(DISTINCT order_id) FILTER (WHERE amt > 0 AND dem_don)::float AS don
            FROM (${one('$3', '$4')}) z GROUP BY 1
          )
          SELECT coalesce(c.key, p.key) AS key,
                 coalesce(c.dt,0)::float AS dt,
                 coalesce(p.dt,0)::float AS dt_truoc,
                 (coalesce(c.dt,0)-coalesce(p.dt,0))::float AS delta_dt,
                 coalesce(c.don,0)::float AS don,
                 coalesce(p.don,0)::float AS don_truoc
          FROM cur c
          FULL OUTER JOIN prev p ON p.key = c.key
          WHERE abs(coalesce(c.dt,0)) + abs(coalesce(p.dt,0)) > 0
          ORDER BY delta_dt ASC
          LIMIT 12`,
          rangeParams
      );
    }
    const vnDon = currentSchema() === 'vietnam';
    const mkBridgeKho = () =>
      vnDon
        ? bridgeDimDon(`coalesce(nullif(btrim(o.kho),''),'(trống)')`)
        : bridgeDim(`coalesce(nullif(btrim(f.kho),''),'(trống)')`);
    const mkBridgePk2 = () =>
      vnDon
        ? bridgeDimDon(`coalesce(nullif(btrim(d.phan_khuc),''),'(trống)')`)
        : bridgeDim(`coalesce(nullif(btrim(d.phan_khuc),''),'(trống)')`);
    const mkBridgeNhom = () =>
      vnDon
        ? bridgeDimDon(`coalesce(nullif(btrim(d.chung_loai),''),'(trống)')`)
        : bridgeDim(`coalesce(nullif(btrim(d.chung_loai),''),'(trống)')`);

    // ---- Khách hàng ----
    let khoO = '';
    const pKh = [from, to];
    if (q.kho && q.kho !== 'All') {
      khoO = ` AND o.kho = ${pushKho(pKh, q.kho)}`;
    }
    const khHangBan = `AND ${sqlOrderHasHangBan('o')}`;
    const mkKhach = () => dbQuery(
        `
        WITH od AS (
          SELECT o.order_id,
                 coalesce(nullif(btrim(o.bill_phone),''), nullif(btrim(o.customer_id),''), o.order_id) AS kh_key,
                 o.bill_phone,
                 nullif(btrim(o.bill_name), '') AS bill_name,
                 (${sqlOrderDtThuc('o')})::float AS dt_clean,
                 o.ngay, o.trang_thai_ten
          FROM ${fq('fact_don_hang_moi_nhat')} o
          ${sqlJoinOrderDtClean('o')}
          WHERE o.ngay BETWEEN $1::date AND $2::date ${khoO}
            AND ${sqlDonConTinhPred('o')}
            AND ${sqlOrderIdNotHop('o.order_id')}
            ${khHangBan}
        ),
        agg AS (
          SELECT od.kh_key,
                 max(${sqlTenKhExpr('od.bill_name')}) AS ten,
                 max(od.bill_phone) AS phone,
                 count(DISTINCT od.order_id)::int AS so_don,
                 sum(od.dt_clean)::float AS dt
          FROM od
          ${sqlJoinDimCustomerOnKhKey('od.kh_key')}
          WHERE ${sqlKhKeyNotHop('od.kh_key')}
          GROUP BY od.kh_key
        )
        SELECT
          count(*)::int AS so_kh,
          count(*) FILTER (WHERE so_don >= 2)::int AS kh_quay_lai,
          CASE WHEN count(*)=0 THEN NULL
               ELSE count(*) FILTER (WHERE so_don >= 2)::float / count(*)::float END AS ty_le_retention
        FROM agg`,
        pKh
    );

    const mkTopKh = () => dbQuery(
        `
        WITH od AS (
          SELECT o.order_id,
                 coalesce(nullif(btrim(o.bill_phone),''), nullif(btrim(o.customer_id),''), o.order_id) AS kh_key,
                 max(nullif(btrim(o.bill_name), '')) AS bill_name,
                 max(o.bill_phone) AS bill_phone,
                 sum((${sqlOrderDtThuc('o')})::float)::float AS dt_clean
          FROM ${fq('fact_don_hang_moi_nhat')} o
          ${sqlJoinOrderDtClean('o')}
          WHERE o.ngay BETWEEN $1::date AND $2::date ${khoO}
            AND ${sqlDonConTinhPred('o')}
            AND ${sqlOrderIdNotHop('o.order_id')}
            ${khHangBan}
          GROUP BY o.order_id,
            coalesce(nullif(btrim(o.bill_phone),''), nullif(btrim(o.customer_id),''), o.order_id)
        ),
        line AS (
          SELECT ct.order_id,
                 sum(coalesce(ct.so_luong, 0))::float AS sl_ban
          FROM ${fq('fact_don_hang_ct_moi_nhat')} ct
          LEFT JOIN ${fq('dim_spu')} d ON d.spu_key = ct.spu_key
          WHERE EXISTS (
            SELECT 1 FROM ${fq('fact_don_hang_moi_nhat')} o
            WHERE o.order_id = ct.order_id
              AND o.ngay BETWEEN $1::date AND $2::date ${khoO}
              AND ${sqlDonConTinhPred('o')}
              ${khHangBan}
          )
            AND ct.spu_key IS NOT NULL AND btrim(ct.spu_key) <> ''
            AND ${DV_LINE_OK}
          GROUP BY ct.order_id
        )
        SELECT od.kh_key,
               max(${sqlTenKhExpr('od.bill_name')}) AS ten,
               max(od.bill_phone) AS phone,
               count(DISTINCT od.order_id)::int AS so_don,
               coalesce(sum(line.sl_ban), 0)::float AS sl_ban,
               sum(od.dt_clean)::float AS dt
        FROM od
        LEFT JOIN line ON line.order_id = od.order_id
        ${sqlJoinDimCustomerOnKhKey('od.kh_key')}
        WHERE ${sqlKhKeyNotHop('od.kh_key')}
        GROUP BY od.kh_key
        ORDER BY dt DESC NULLS LAST, so_don DESC`,
        pKh
    );

    // ---- Kênh ----
    const pKenh = [from, to, prevFrom, prevTo];
    let khoK = '';
    if (q.kho && q.kho !== 'All') khoK = ` AND o.kho = ${sqlGiaTriKho('$5', q.kho)}`;
    const kenhParams = q.kho && q.kho !== 'All' ? [...pKenh, q.kho] : pKenh;
    // Global: bỏ dòng chưa gắn mã trên POS như ô tổng doanh thu, để cộng các kênh đúng bằng ô tổng.
    const laGlobal = currentSchema() === 'global';
    const joinKhongMa = laGlobal
      ? `LEFT JOIN (SELECT ct.order_id, sum(${ODC_LINE_REV})::float AS rev FROM ${fq('fact_don_hang_ct_moi_nhat')} ct
                    WHERE ct.spu_key = 'KHONG_XAC_DINH' GROUP BY 1) km ON km.order_id = o.order_id`
      : '';
    const dtKenh = laGlobal
      ? `CASE WHEN coalesce(_odc.rev_all,0) > 0
                 THEN ${sqlTienGoc('o')} * (greatest(_odc.rev_ok - coalesce(km.rev,0), 0) / _odc.rev_all)
                 ELSE ${sqlTienGoc('o')} END`
      : sqlOrderDtClean('o');
    const mkByKenh = () => dbQuery(
        `
        WITH cur AS (
          SELECT coalesce(nullif(btrim(o.kenh),''),'Web') AS kenh,
                 count(DISTINCT o.order_id) FILTER (WHERE o.dem_don)::int AS don,
                 sum((${dtKenh})::float)::float AS dt
          FROM ${fq('fact_don_hang_moi_nhat')} o
          ${sqlJoinOrderDtClean('o')}
          ${joinKhongMa}
          WHERE o.ngay BETWEEN $1::date AND $2::date ${khoK}
            AND ${sqlDonKhongChiHop('o')}
          GROUP BY 1
        ),
        prev AS (
          SELECT coalesce(nullif(btrim(o.kenh),''),'Web') AS kenh,
                 count(DISTINCT o.order_id) FILTER (WHERE o.dem_don)::int AS don,
                 sum((${dtKenh})::float)::float AS dt
          FROM ${fq('fact_don_hang_moi_nhat')} o
          ${sqlJoinOrderDtClean('o')}
          ${joinKhongMa}
          WHERE o.ngay BETWEEN $3::date AND $4::date ${khoK}
            AND ${sqlDonKhongChiHop('o')}
          GROUP BY 1
        )
        SELECT coalesce(c.kenh, p.kenh) AS kenh,
               coalesce(c.dt,0)::float AS dt,
               coalesce(p.dt,0)::float AS dt_truoc,
               (coalesce(c.dt,0)-coalesce(p.dt,0))::float AS delta_dt,
               coalesce(c.don,0)::int AS don,
               coalesce(p.don,0)::int AS don_truoc
        FROM cur c FULL OUTER JOIN prev p ON p.kenh = c.kenh
        ORDER BY delta_dt ASC`,
        kenhParams
    );

    // ---- Khu vực, giới tính khách: cùng cách tính với bảng kênh nên cộng lại bằng ô tổng ----
    const mkKhachVung = () => dbQuery(
        `
        SELECT ${laGlobal ? 'o.order_id' : 'o.system_id'}::text AS ma,
               (CASE WHEN bool_or(o.dem_don) THEN 1 ELSE 0 END)::int AS don,
               sum((${dtKenh})::float)::float AS dt
        FROM ${fq('fact_don_hang_moi_nhat')} o
        ${sqlJoinOrderDtClean('o')}
        ${joinKhongMa}
        WHERE o.ngay BETWEEN $1::date AND $2::date ${khoO}
          AND ${sqlDonKhongChiHop('o')}
        GROUP BY o.order_id, 1`,
        pKh
    );

    // ---- Giá / KM (từ dòng đơn) ----
    const pKm = [from, to];
    let khoCt = '';
    if (q.kho && q.kho !== 'All') khoCt = ` AND ct.kho = ${pushKho(pKm, q.kho)}`;
    const mkKm = () => dbQuery(
        `
        SELECT
          sum(ct.so_luong * coalesce(ct.gia_niem_yet,0))::float AS gia_niem_yet,
          sum(ct.so_luong * coalesce(ct.gia_niem_yet,0) - coalesce(ct.tong_giam_dong,0))::float AS gia_ban,
          sum(coalesce(ct.tong_giam_dong,0))::float AS giam_gia,
          CASE WHEN sum(ct.so_luong * coalesce(ct.gia_niem_yet,0))=0 THEN NULL
               ELSE sum(coalesce(ct.tong_giam_dong,0))
                    / sum(ct.so_luong * coalesce(ct.gia_niem_yet,0)) END AS ty_le_giam
        FROM ${fq('fact_don_hang_ct_moi_nhat')} ct
        JOIN ${fq('fact_don_hang_moi_nhat')} o ON o.order_id = ct.order_id
        LEFT JOIN ${fq('dim_spu')} d ON d.spu_key = ct.spu_key
        WHERE ct.ngay BETWEEN $1::date AND $2::date ${khoCt}
          AND ${sqlOrderChotDtPred('o')}
          ${notDichVuDt('d')}`,
        pKm
    );

    // ---- NV ngôi sao: cùng rule KPI Số đơn, NV chăm sóc ----
    const mkByNv = () => dbQuery(
        `
        SELECT coalesce(nullif(btrim(o.nv_ban),''),'(trống)') AS nv,
               count(DISTINCT o.order_id) FILTER (WHERE o.dem_don)::int AS don,
               coalesce(sum(${sqlOrderDtClean('o')}),0)::float AS dt
        FROM ${fq('fact_don_hang_moi_nhat')} o
        ${sqlJoinOrderDtClean('o')}
        WHERE o.ngay BETWEEN $1::date AND $2::date ${khoO}
          AND ${sqlDonKhongChiHop('o')}
        GROUP BY 1 ORDER BY dt DESC NULLS LAST LIMIT 12`,
        pKh
    );

    // Hủy/hoàn: so cùng kỳ tháng trước (1–26/11 vs 1–26/10). Không gộp part_returned.
    const { prevFrom: huyPrevFrom, prevTo: huyPrevTo } = prevMonthAlign(from, to);
    const pTra = [from, to, huyPrevFrom, huyPrevTo];
    let khoTra = '';
    if (q.kho && q.kho !== 'All') khoTra = ` AND o.kho = ${pushKho(pTra, q.kho)}`;
    const mkTra = () => dbQuery(
        `
        SELECT
          count(*) FILTER (WHERE ${sqlHuyTrongKyPred('o', '$1', '$2')})::int AS don_huy,
          count(*) FILTER (WHERE ${sqlHoanTrongKyPred('o', '$1', '$2')})::int AS don_hoan,
          count(*) FILTER (WHERE ${sqlHoan1pTrongKyPred('o', '$1', '$2')})::int AS don_hoan_1p,
          count(*) FILTER (WHERE ${sqlHuyTrongKyPred('o', '$3', '$4')})::int AS don_huy_truoc,
          count(*) FILTER (WHERE ${sqlHoanTrongKyPred('o', '$3', '$4')})::int AS don_hoan_truoc
        FROM ${fq('fact_don_hang_moi_nhat')} o
        WHERE (
          ${sqlHuyTrongKyPred('o', '$1', '$2')}
          OR ${sqlHoanTrongKyPred('o', '$1', '$2')}
          OR ${sqlHoan1pTrongKyPred('o', '$1', '$2')}
          OR ${sqlHuyTrongKyPred('o', '$3', '$4')}
          OR ${sqlHoanTrongKyPred('o', '$3', '$4')}
          OR ${sqlHoan1pTrongKyPred('o', '$3', '$4')}
        )
          AND ${sqlDonKhongChiHop('o')}
          ${khoTra}`,
        pTra
    );

    // Lý do nối theo mã đơn POS (Global) hoặc mã đơn trong Sapo (Việt Nam, Đồ da), kèm ô lý do có sẵn trên đơn.
    const khoaLyDo = `(${currentSchema() === 'global' ? 'o.order_id' : 'o.system_id'} || '|' || coalesce(o.ly_do_tra,''))`;
    // Đơn hoàn — gom theo SPU (không cần mã đơn, FE: spu_hoan_rows); bỏ hộp, khăn lau, nước rửa, dịch vụ
    // Sapo đưa số lượng, tiền của món đã trả về 0: lấy số lượng lúc đặt, chia tiền khách trả của cả đơn theo giá từng món.
    const laSapo = currentSchema() !== 'global';
    const dongHoan = laSapo
        ? `(SELECT fo.order_name AS order_id, ol.sku, ol.spu AS spu_key, ol.title AS ten_san_pham,
                   coalesce(ol.quantity_goc, ol.quantity, 0) AS so_luong,
                   coalesce(ol.quantity_goc, ol.quantity, 0) * coalesce(ol.price,0)
                     / nullif(sum(coalesce(ol.quantity_goc, ol.quantity, 0) * coalesce(ol.price,0)) OVER (PARTITION BY ol.order_key), 0) AS phan
            FROM ${fq('fact_order')} fo JOIN ${fq('fact_order_line')} ol ON ol.order_key = fo.order_key
            WHERE fo.order_name IN (SELECT o.order_id FROM ${fq('fact_don_hang_moi_nhat')} o WHERE ${sqlHoanTrongKyPred('o', '$1', '$2')}))`
        : fq('fact_don_hang_ct_moi_nhat');
    const tienHoan = laSapo
        ? 'coalesce(sum(o.tong_sau_giam * ct.phan),0)::float'
        : 'coalesce(sum(ct.so_luong * coalesce(ct.gia_niem_yet,0) - coalesce(ct.tong_giam_dong,0)),0)::float';
    const mkDonHoanRows = () => dbQuery(
        `
        SELECT coalesce(nullif(btrim(ct.spu_key),''), nullif(btrim(ct.sku),''), '(trống)') AS spu,
               max(coalesce(nullif(btrim(ct.ten_san_pham),''),'')) AS ten,
               count(DISTINCT o.order_id)::int AS so_don,
               coalesce(sum(ct.so_luong),0)::float AS so_luong,
               ${tienHoan} AS tong_tien,
               max(${sqlNgayHoan('o')})::text AS ngay,
               string_agg(DISTINCT coalesce(nullif(btrim(o.kho),''),'—'), ', ') AS kho,
               array_agg(DISTINCT ${khoaLyDo}) AS ds_don
        FROM ${fq('fact_don_hang_moi_nhat')} o
        JOIN ${dongHoan} ct ON ct.order_id = o.order_id
        LEFT JOIN ${fq('dim_spu')} dsl ON dsl.spu_key = ct.spu_key
        WHERE ${sqlHoanTrongKyPred('o', '$1', '$2')} ${khoO}
          AND (${sqlGiuDtPred('ct.spu_key', 'dsl.ten_san_pham')} OR ${sqlSlHangBanPred('ct', 'dsl')})
        GROUP BY 1
        ORDER BY so_don DESC, tong_tien DESC
        LIMIT 300`,
        pKh
    );

    const mkDonHoanByNv = () => dbQuery(
        `
        SELECT coalesce(nullif(btrim(o.nv_ban),''), '(trống)') AS nv,
               count(*)::int AS so_don,
               coalesce(sum(o.tong_sau_giam),0)::float AS tong_tien
        FROM ${fq('fact_don_hang_moi_nhat')} o
        WHERE ${sqlHoanTrongKyPred('o', '$1', '$2')} ${khoO}
          AND ${sqlDonKhongChiHop('o')}
        GROUP BY 1
        ORDER BY so_don DESC, tong_tien DESC`,
        pKh
    );

    // Đơn hủy — gom theo SPU (không cần mã đơn)
    const mkDonHuyRows = () => dbQuery(
        `
        SELECT coalesce(nullif(btrim(ct.spu_key),''), nullif(btrim(ct.sku),''), '(trống)') AS spu,
               max(coalesce(nullif(btrim(ct.ten_san_pham),''),'')) AS ten,
               count(DISTINCT o.order_id)::int AS so_don,
               coalesce(sum(ct.so_luong),0)::float AS so_luong,
               coalesce(sum(ct.so_luong * coalesce(ct.gia_niem_yet,0) - coalesce(ct.tong_giam_dong,0)),0)::float AS tong_tien,
               max(${sqlNgayHuy('o')})::text AS ngay,
               string_agg(DISTINCT coalesce(nullif(btrim(o.kho),''),'—'), ', ') AS kho,
               array_agg(DISTINCT ${khoaLyDo}) AS ds_don
        FROM ${fq('fact_don_hang_moi_nhat')} o
        JOIN ${fq('fact_don_hang_ct_moi_nhat')} ct ON ct.order_id = o.order_id
        LEFT JOIN ${fq('dim_spu')} dsl ON dsl.spu_key = ct.spu_key
        WHERE ${sqlHuyTrongKyPred('o', '$1', '$2')} ${khoO}
          AND (${sqlGiuDtPred('ct.spu_key', 'dsl.ten_san_pham')} OR ${sqlSlHangBanPred('ct', 'dsl')})
        GROUP BY 1
        ORDER BY so_don DESC, tong_tien DESC
        LIMIT 300`,
        pKh
    );

    const mkDonHuyByNv = () => dbQuery(
        `
        SELECT coalesce(nullif(btrim(o.nv_ban),''), '(trống)') AS nv,
               count(*)::int AS so_don,
               coalesce(sum(o.tong_sau_giam),0)::float AS tong_tien
        FROM ${fq('fact_don_hang_moi_nhat')} o
        WHERE ${sqlHuyTrongKyPred('o', '$1', '$2')} ${khoO}
          AND ${sqlDonKhongChiHop('o')}
        GROUP BY 1
        ORDER BY so_don DESC, tong_tien DESC`,
        pKh
    );

    const mkMaBo = () =>
      dbQuery(
        `SELECT spu_key, coalesce(ten_san_pham, ghi_chu) AS ten_san_pham, ly_do
           FROM ${fq('vw_spu_loai_tru_doanh_thu')} ORDER BY spu_key`
      ).catch(() =>
        dbQuery(
          `SELECT spu_key, ten_san_pham, phan_khuc AS ly_do
           FROM ${fq('dim_spu')} WHERE phan_khuc = 'Dịch vụ/Đặt hàng' ORDER BY 1`
        )
      );

    const [
      rKpiCur, rKpiPrev, rDonSpCur, rDonSpPrev,
      rBridgeKho, rBridgePk2, rBridgeNhom,
      rKhach, rTopKh, rByKenh, rKm, rByNv, rTra,
      rDonHoanRows, rDonHoanByNv, rDonHuyRows, rDonHuyByNv, rMaBo, rKhachVung,
    ] = await ptDtAll([
      mkKpiCur, mkKpiPrev, mkDonSpCur, mkDonSpPrev,
      mkBridgeKho, mkBridgePk2, mkBridgeNhom,
      mkKhach, mkTopKh, mkByKenh, mkKm, mkByNv, mkTra,
      mkDonHoanRows, mkDonHoanByNv, mkDonHuyRows, mkDonHuyByNv, mkMaBo, mkKhachVung,
    ]);

    const kpiCur = rKpiCur.rows[0];
    const kpiPrev = rKpiPrev.rows[0];
    const donSpCur = rDonSpCur.rows[0];
    const donSpPrev = rDonSpPrev.rows[0];
    const bridgeKho = rBridgeKho.rows;
    const bridgePk2 = rBridgePk2.rows;
    const bridgeNhom = rBridgeNhom.rows;
    const khach = rKhach.rows[0];
    const topKh = rTopKh.rows.map((r) => ({
      ...r,
      kh_key: r.kh_key != null && String(r.kh_key).trim() !== '' ? String(r.kh_key) : r.kh_key,
      phone: r.phone != null && String(r.phone).trim() !== '' ? String(r.phone) : r.phone,
    }));
    const byKenh = rByKenh.rows;
    const km = rKm.rows[0];
    const byNv = rByNv.rows;
    const traHangStatus = rTra.rows[0];
    const donHoanRows = ghepLyDo(rDonHoanRows.rows, currentSchema() === 'global');
    const donHoanByNv = rDonHoanByNv.rows;
    const donHuyRows = ghepLyDo(rDonHuyRows.rows, currentSchema() === 'global');
    const donHuyByNv = rDonHuyByNv.rows;
    const maBoSafe = rMaBo.rows;

    const traHang = {
      don_huy: traHangStatus.don_huy,
      don_hoan: traHangStatus.don_hoan,
      don_hoan_1p: traHangStatus.don_hoan_1p,
      don_huy_truoc: traHangStatus.don_huy_truoc,
      don_hoan_truoc: traHangStatus.don_hoan_truoc,
      compare_hint: 'cùng kỳ tháng trước',
      prior_from: huyPrevFrom,
      prior_to: huyPrevTo,
    };

    const dt = kpiCur.dt || 0;
    const dtTruoc = kpiPrev.dt || 0;
    const delta = dt - dtTruoc;

    return {
      from,
      to,
      prevFrom,
      prevTo,
      days,
      coverage,
      compare_hint: compareLabel,
      kpi: {
        dt,
        so_don: donSpCur.so_don,
        so_san_pham: donSpCur.so_san_pham,
        dt_truoc: dtTruoc,
        so_don_truoc: donSpPrev.so_don,
        so_san_pham_truoc: donSpPrev.so_san_pham,
        delta_dt: delta,
        delta_pct: dtTruoc ? delta / dtTruoc : null,
        tb_don: donSpCur.so_don ? dt / donSpCur.so_don : null,
        tb_don_truoc: donSpPrev.so_don ? dtTruoc / donSpPrev.so_don : null,
      },
      bridge: {
        kho: bridgeKho,
        phan_khuc: bridgePk2,
        chung_loai: bridgeNhom,
      },
      khach: { ...khach, top: topKh },
      khach_vung: ghepKhachVung(rKhachVung.rows, laGlobal),
      kenh: byKenh,
      khuyen_mai: km,
      van_hanh: {
        nv: byNv,
        tra_hang: traHang,
        spu_huy_rows: donHuyRows,
        don_huy_by_nv: donHuyByNv,
        spu_hoan_rows: donHoanRows,
        don_hoan_by_nv: donHoanByNv,
      },
      ma_bo_dt: maBoSafe,
      notes: {
        ads: 'Chi phí quảng cáo theo kênh chưa có trong Sapo — ROAS cần nhập tay/bảng ads.',
        gold: 'Giá vàng/bạc ngày chưa nạp — dùng bảng fact_gold_price (schema vietnam) khi có.',
        exclude: 'Doanh thu tổng đã loại Dịch vụ/Đặt hàng; Mã trung gian vẫn tính.',
        ky_truoc: `Kỳ này = ${from} → ${to} (${days} ngày). Kỳ trước = ${prevFrom} → ${prevTo} (cùng ${days} ngày liền trước, không phải tháng lịch).`,
        don_huy:
          currentSchema() === 'global'
            ? 'Global: Hủy/Hoàn theo «Thời gian cập nhật trạng thái» POS (ngay_huy / ngay_hoan). Hoàn 1 phần riêng. NV chăm sóc (nv_ban).'
            : 'VN Sapo: Hủy/Hoàn theo ngày cập nhật (cancelled_on / modified_on), không ngày chốt. Chạy sync_vn_hoan_huy_dates.js. NV (nv_ban).',
      },
    };
  }
}

/** Trang Tồn xấu đã đẩy — cohort tồn cuối kỳ tại ngày chốt (mặc định 30 ngày trước) + tiến độ đẩy tới cuối kỳ. */
// VN: loại đơn Xuất hủy (tags/note ~ xuất hủy) và đơn 0đ (subtotal_price <= 0: bảo hành/quà tặng) khỏi SL/DT đẩy.
const SQL_XUAT_HUY_VN = `(lower(coalesce(o.tags,'')) ~ 'xuất\\s*h[uủ]y|xuat\\s*huy' OR lower(coalesce(o.note,'')) ~ 'xuất\\s*h[uủ]y|xuat\\s*huy')`;
const SQL_BAN_THAT_VN = `(NOT ${SQL_XUAT_HUY_VN} AND coalesce(o.subtotal_price, 0) > 0)`;

async function dayTonXau(q) {
  const { from, to } = parseRange(q);
  const shiftYmd = (ymd, days) => {
    const d = new Date(`${ymd}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
  };
  const diffDays = (a, b) =>
    Math.max(0, Math.round((new Date(`${b}T00:00:00Z`) - new Date(`${a}T00:00:00Z`)) / 86400000));
  const kyLabelOf = (ymd) => {
    const day = Number(ymd.slice(8, 10));
    if (day <= 10) return '1. Đầu tháng';
    if (day <= 20) return '2. Giữa tháng';
    return '3. Cuối tháng';
  };

  return withDb(async (c) => {
    const asOf = await tonCuoiKyNgay(from, to, q.kho);
    if (!asOf) {
      return {
        from,
        to,
        asOf: null,
        snap: null,
        snap30: null,
        snapshots: [],
        kpi: null,
        byKho: [],
        rows: [],
        note: 'Chưa có tồn kho cuối kỳ trong khoảng ngày đã chọn.',
      };
    }

    const invScopeT = sqlTonKhoScope('t');
    const pDates = [asOf];
    let khoDateWhere = '';
    if (q.kho && q.kho !== 'All') khoDateWhere = ` AND t.kho = ${pushKho(pDates, q.kho)}`;
    // invDates và savedSnaps đều chỉ phụ thuộc asOf → chạy song song.
    // savedSnaps lỗi (chưa có bảng snapshot) thì trả [] để không chặn luồng.
    const [invDatesRes, savedSnapsRes] = await Promise.all([
      c.query(
        `SELECT DISTINCT t.ngay::text AS d
         FROM ${fq('fact_ton_kho_moi_nhat')} t
         WHERE t.ngay <= $1::date ${invScopeT} ${khoDateWhere}
         ORDER BY d DESC`,
        pDates
      ),
      c
        .query(
          `SELECT ngay_snapshot::text AS ngay_snapshot,
                  coalesce(max(ky_trong_thang)::text, '') AS ky_trong_thang,
                  ${currentSchema() === 'vietnam' ? 'count(DISTINCT spu_key)' : 'count(*)'}::int AS so_ma
           FROM ${fq('snapshot_ton_xau')}
           WHERE ngay_snapshot <= $1::date
           GROUP BY ngay_snapshot
           ORDER BY ngay_snapshot DESC`,
          [asOf]
        )
        .catch(() => ({ rows: [] })),
    ]);
    const invDates = invDatesRes.rows.map((r) => r.d);
    const savedSnaps = savedSnapsRes.rows;
    const savedMap = new Map(savedSnaps.map((s) => [s.ngay_snapshot, s]));

    const target30 = shiftYmd(asOf, -30);
    let snap30 = invDates.find((d) => d <= target30) || null;
    // Chưa đủ 30 ngày lịch sử tồn (vd. Global mới có tồn từ 13/12) → lấy ngày SỚM NHẤT có dữ liệu
    // (cửa sổ dài nhất), và báo cho FE để không ghi nhầm «30 ngày trước».
    let snap30Du = !!snap30;
    if (!snap30 && invDates.length > 1) {
      const oldest = invDates[invDates.length - 1];
      snap30 = oldest < asOf ? oldest : null;
      snap30Du = false;
    }

    const reqSnap =
      q.ngay_snapshot && /^\d{4}-\d{2}-\d{2}$/.test(q.ngay_snapshot) ? q.ngay_snapshot : null;
    const validSet = new Set([...invDates, ...savedSnaps.map((s) => s.ngay_snapshot)]);
    let snap = reqSnap && validSet.has(reqSnap) ? reqSnap : null;
    if (!snap) {
      // Mặc định: kỳ chốt gần nhất đã lưu (đầu / giữa / cuối tháng) trước ngày cuối bộ lọc.
      const kyGanNhat = savedSnaps.find(
        (s) => s.ngay_snapshot < asOf && /đầu|giữa|cuối/i.test(s.ky_trong_thang || '')
      )?.ngay_snapshot;
      snap =
        kyGanNhat ||
        (snap30 && snap30 < asOf ? snap30 : null) ||
        savedSnaps.find((s) => s.ngay_snapshot < asOf)?.ngay_snapshot ||
        invDates.find((d) => d < asOf) ||
        invDates[0] ||
        savedSnaps[0]?.ngay_snapshot ||
        null;
    }

    if (!snap) {
      return {
        from,
        to,
        asOf,
        snap: null,
        snap30: null,
        snapshots: [],
        kpi: null,
        byKho: [],
        rows: [],
        note: 'Chưa đủ lịch sử tồn kho cuối kỳ để đối chiếu kỳ trước.',
      };
    }

    // Gom danh sách kỳ chốt gợi ý: 30 ngày trước + các kỳ đã chốt + mốc 01/15/cuối tháng gần đây
    const candSet = new Set();
    if (snap30 && snap30 < asOf) candSet.add(snap30);
    if (snap) candSet.add(snap);
    for (const s of savedSnaps) {
      if (s.ngay_snapshot < asOf) candSet.add(s.ngay_snapshot);
    }
    const minMilestone = shiftYmd(asOf, -120);
    for (const d of invDates) {
      if (d >= asOf || d < minMilestone) continue;
      const day = d.slice(8, 10);
      const isMonthEnd = shiftYmd(d, 1).slice(8, 10) === '01';
      if (day === '01' || day === '15' || isMonthEnd) candSet.add(d);
    }

    const snapshots = [...candSet]
      .sort((a, b) => b.localeCompare(a))
      .map((d) => {
        const sv = savedMap.get(d);
        return {
          ngay_snapshot: d,
          ky_trong_thang: kyLabelOf(d),
          is_30d: d === snap30,
          days_window: diffDays(d, asOf),
          // Global: số mã lưu lúc chốt đếm theo từng kho Nhật riêng, khác cách tính chung → chỉ hiện ở kỳ đang xem.
          so_ma: sv && currentSchema() === 'vietnam' ? Number(sv.so_ma) || 0 : null,
          so_ma_da_day: null,
        };
      });

    // Global: cohort SPU × kho, hai kho Nhật gộp làm một. Việt Nam: gộp mọi kho theo SPU (không tách từng kho).
    const perKho = currentSchema() !== 'vietnam';

    // $1 = snap, $2 = asOf
    const p = [snap, asOf];
    let khoWhereT = '';
    let khoWhereF = '';
    let khoWhereDon = '';
    if (q.kho && q.kho !== 'All') {
      const kp = pushParams(p, q.kho);
      khoWhereT = ` AND t.kho = ${sqlGiaTriKho(kp, q.kho)}`;
      // Lọc 1 kho Nhật: tồn lấy đúng kho đó, số bán lấy chung cả hai kho Nhật.
      khoWhereF = ` AND ${sqlThuocNhomKho('f.kho', kp, q.kho)}`;
      khoWhereDon = currentSchema() === 'vietnam' ? ` AND l.name = ${sqlGiaTriKho(kp, q.kho)}` : ` AND ${sqlThuocNhomKho('ct.kho', kp, q.kho)}`;
    }

    let dimExtraWhere = '';
    if (q.phan_nhom && q.phan_nhom !== 'All') {
      dimExtraWhere += ` AND d.chung_loai = ${pushMuc(p, q.phan_nhom)}`;
    } else {
      dimExtraWhere += ` AND coalesce(d.chung_loai, '') <> 'Các sản phẩm khác'`;
    }
    if (q.ma_cu_moi && q.ma_cu_moi !== 'All') {
      dimExtraWhere += ` AND coalesce(nullif(btrim(d.ma_cu_moi),''),'Mã cũ') = ${pushParams(p, q.ma_cu_moi)}`;
    }
    if (q.spu && q.spu !== 'All') {
      dimExtraWhere += ` AND ts.spu_key = ${pushParams(p, String(q.spu).trim().toUpperCase())}`;
    }

    const isXuatHuySql = SQL_XUAT_HUY_VN;
    const isValidVnSaleSql = SQL_BAN_THAT_VN;

    // VN: xét «tồn xấu» theo số bán gộp mọi kho, kể cả khi lọc 1 kho.
    const metricBeforeCte =
      currentSchema() === 'vietnam'
        ? `
      metric_before AS MATERIALIZED (
        SELECT ol.spu AS spu_key,
               ${perKho ? "coalesce(l.name, '') AS kho," : "''::text AS kho,"}
               ${sqlSumSlInPkWindow('ol.quantity', 'ol.date_key', '$1', 'd.ten_san_pham', "coalesce(l.name, '')")} AS sl_30
        FROM ${fq('fact_order_line')} ol
        JOIN ${fq('fact_order')} o ON o.order_key = ol.order_key
        LEFT JOIN ${fq('dim_location')} l ON l.location_key = ol.location_key
        JOIN ${fq('dim_spu')} d ON d.spu_key = ol.spu
        WHERE o.cancelled_at IS NULL
          AND ${sqlMetricBanOuterWhere('ol.date_key', '$1')}
          AND NOT EXISTS (SELECT 1 FROM ${fq('kho_loai_tru')} x WHERE x.kho = l.name)
          AND ${isValidVnSaleSql}
        GROUP BY ol.spu${perKho ? ', l.name' : ''}
      )`
        : `
      metric_before AS MATERIALIZED (
        SELECT f.spu_key,
               ${perKho ? `${sqlNhomKho('f.kho')} AS kho,` : "''::text AS kho,"}
               ${sqlSumSlInPkWindow('f.so_luong', 'f.ngay', '$1', 'd.ten_san_pham', 'f.kho')} AS sl_30
        FROM ${fq('fact_doanh_thu_moi_nhat')} f
        JOIN ${fq('dim_spu')} d ON d.spu_key = f.spu_key
        WHERE ${sqlMetricBanOuterWhere('f.ngay', '$1')}
          ${sqlTonKhoScope('f')} ${khoWhereF}
        GROUP BY f.spu_key${perKho ? `, ${sqlNhomKho('f.kho')}` : ''}
      )`;

    const banAndDonCte =
      currentSchema() === 'vietnam'
        ? `
      ban_sau AS MATERIALIZED (
        SELECT ol.spu AS spu_key,
               ${perKho ? "coalesce(l.name, '') AS kho," : "''::text AS kho,"}
               coalesce(sum(ol.quantity) FILTER (WHERE ${isValidVnSaleSql}), 0)::float AS sl_ban_sau_chot,
               coalesce(sum(ol.line_amount * (1 - coalesce(dd.ty_le,0))) FILTER (WHERE ${isValidVnSaleSql}), 0)::float AS dt_sau_chot,
               coalesce(sum(ol.quantity) FILTER (WHERE ${isXuatHuySql}), 0)::float AS sl_xuat_huy,
               count(DISTINCT ol.order_key) FILTER (WHERE ${isValidVnSaleSql})::float AS line_chot
        FROM ${fq('fact_order_line')} ol
        JOIN ${fq('fact_order')} o ON o.order_key = ol.order_key
        LEFT JOIN ${fq('don_doi_tam')} dd ON dd.k = o.order_key::text -- đơn đổi hàng: xem donDoi.js
        LEFT JOIN ${fq('dim_location')} l ON l.location_key = ol.location_key
        WHERE o.cancelled_at IS NULL
          AND ol.date_key > $1::date AND ol.date_key <= $2::date
          AND NOT EXISTS (SELECT 1 FROM ${fq('kho_loai_tru')} x WHERE x.kho = l.name)
          ${khoWhereDon}
        GROUP BY ol.spu${perKho ? ', l.name' : ''}
      ),
      don_sau AS MATERIALIZED (
        SELECT ol.spu AS spu_key,
               ${perKho ? "coalesce(l.name, '') AS kho," : "''::text AS kho,"}
               count(DISTINCT ol.order_key)::float AS don_chot_sau_chot
        FROM ${fq('fact_order_line')} ol
        JOIN ${fq('fact_order')} o ON o.order_key = ol.order_key
        LEFT JOIN ${fq('dim_location')} l ON l.location_key = ol.location_key
        WHERE o.cancelled_at IS NULL
          AND ol.date_key > $1::date AND ol.date_key <= $2::date
          AND NOT EXISTS (SELECT 1 FROM ${fq('kho_loai_tru')} x WHERE x.kho = l.name)
          AND ${isValidVnSaleSql}
          ${khoWhereDon}
        GROUP BY ol.spu${perKho ? ', l.name' : ''}
      )`
        : `
      ban_sau AS MATERIALIZED (
        SELECT f.spu_key,
               ${perKho ? `${sqlNhomKho('f.kho')} AS kho,` : "''::text AS kho,"}
               coalesce(sum(f.so_luong), 0)::float AS sl_ban_sau_chot,
               coalesce(sum(f.order_revenue_vnd), 0)::float AS dt_sau_chot,
               0::float AS sl_xuat_huy,
               coalesce(sum(f.don_chot), 0)::float AS line_chot
        FROM ${fq('fact_doanh_thu_moi_nhat')} f
        WHERE f.ngay > $1::date AND f.ngay <= $2::date
          ${sqlTonKhoScope('f')} ${khoWhereF}
        GROUP BY f.spu_key${perKho ? `, ${sqlNhomKho('f.kho')}` : ''}
      ),
      don_sau AS MATERIALIZED (
        SELECT ct.spu_key,
               ${perKho ? `${sqlNhomKho('ct.kho')} AS kho,` : "''::text AS kho,"}
               count(DISTINCT ct.order_id) FILTER (
                 WHERE o.trang_thai_ten NOT IN ('canceled', 'returned')
               )::float AS don_chot_sau_chot
        FROM ${fq('fact_don_hang_ct_moi_nhat')} ct
        JOIN ${fq('fact_don_hang_moi_nhat')} o ON o.order_id = ct.order_id
        WHERE ct.ngay > $1::date AND ct.ngay <= $2::date
          ${sqlTonKhoScope('ct')} ${khoWhereDon}
        GROUP BY ct.spu_key${perKho ? `, ${sqlNhomKho('ct.kho')}` : ''}
      )`;

    const allRows = (
      await c.query(
        `
      WITH ${metricBeforeCte},
      ton_snap AS MATERIALIZED (
        SELECT t.spu_key,
               ${perKho ? `${sqlNhomKho('t.kho')} AS kho,` : "''::text AS kho,"}
               sum(t.inventory_qty)::float AS ton_luc_chot,
               sum(t.inventory_value)::float AS gt_luc_chot
        FROM ${fq('fact_ton_kho_moi_nhat')} t
        WHERE t.ngay = $1::date
          ${sqlTonKhoScope('t')} ${khoWhereT}
        GROUP BY t.spu_key${perKho ? `, ${sqlNhomKho('t.kho')}` : ''}
        HAVING sum(t.inventory_qty) > 0
      ),
      cohort AS MATERIALIZED (
        SELECT ts.spu_key, ts.kho, d.ten_san_pham,
               ts.ton_luc_chot, ts.gt_luc_chot
        FROM ton_snap ts
        JOIN ${fq('dim_spu')} d ON d.spu_key = ts.spu_key
        LEFT JOIN metric_before m ON m.spu_key = ts.spu_key AND m.kho = ts.kho${perKho ? `
        LEFT JOIN ${sqlVeKhoChuaDu60('$1')} ve ON ve.spu_key = ts.spu_key AND ve.kho = ts.kho` : ''}
        WHERE coalesce(d.phan_khuc, '') <> 'Xi'${perKho ? `
          AND NOT ${sqlLaCheTacMoiVe('m.sl_30', 'd.ten_san_pham', 've.ngay_ve')}` : ''}
          ${sqlTonKhoDimIn('d', 'ts')}
          AND ${sqlNgayTaoDuTuoiPk('d.ngay_tao_ma', '$1', 'd.ten_san_pham')}
          AND coalesce(m.sl_30, 0) <= 0
          ${dimExtraWhere}
      ),
      ${banAndDonCte},
      ton_end AS MATERIALIZED (
        SELECT t.spu_key,
               ${perKho ? `${sqlNhomKho('t.kho')} AS kho,` : "''::text AS kho,"}
               sum(t.inventory_qty)::float AS ton_hien_tai,
               sum(t.inventory_value)::float AS gt_hien_tai
        FROM ${fq('fact_ton_kho_moi_nhat')} t
        WHERE t.ngay = $2::date
          ${sqlTonKhoScope('t')} ${khoWhereT}
        GROUP BY t.spu_key${perKho ? `, ${sqlNhomKho('t.kho')}` : ''}
        HAVING sum(t.inventory_qty) <> 0
      )
      SELECT c.spu_key,
             c.ten_san_pham,
             coalesce(c.kho, '') AS kho,
             $1::text AS ngay_snapshot,
             c.ton_luc_chot,
             c.gt_luc_chot,
             coalesce(
               ds.don_chot_sau_chot,
               CASE WHEN coalesce(b.sl_ban_sau_chot, 0) > 0 THEN b.line_chot ELSE 0 END,
               0
             )::float AS don_chot,
             coalesce(b.sl_ban_sau_chot, 0)::float AS sl_ban_sau_chot,
             coalesce(b.sl_xuat_huy, 0)::float AS sl_xuat_huy,
             coalesce(b.dt_sau_chot, 0)::float AS dt_sau_chot,
             coalesce(te.ton_hien_tai, 0)::float AS ton_hien_tai,
             coalesce(te.gt_hien_tai, 0)::float AS gt_hien_tai,
             greatest(c.ton_luc_chot - coalesce(te.ton_hien_tai, 0), 0)::float AS sl_giam_ton,
             greatest(c.gt_luc_chot - coalesce(te.gt_hien_tai, 0), 0)::float AS gt_giam_ton,
             least(c.ton_luc_chot, greatest(coalesce(b.sl_ban_sau_chot, 0), 0))::float AS sl_day_ban,
             CASE
               WHEN c.ton_luc_chot > 0
                 THEN c.gt_luc_chot * (least(c.ton_luc_chot, greatest(coalesce(b.sl_ban_sau_chot, 0), 0)) / c.ton_luc_chot)
               ELSE 0
             END::float AS gt_da_day,
             CASE
               WHEN coalesce(b.sl_ban_sau_chot, 0) > 0 OR coalesce(ds.don_chot_sau_chot, 0) >= 1
                 THEN 'Đã đẩy'
               ELSE 'Chưa đẩy'
             END AS trang_thai_day
      FROM cohort c
      LEFT JOIN ban_sau b ON b.spu_key = c.spu_key AND b.kho = c.kho
      LEFT JOIN don_sau ds ON ds.spu_key = c.spu_key AND ds.kho = c.kho
      LEFT JOIN ton_end te ON te.spu_key = c.spu_key AND te.kho = c.kho
      ORDER BY
        CASE WHEN coalesce(b.sl_ban_sau_chot, 0) > 0 OR coalesce(ds.don_chot_sau_chot, 0) >= 1 THEN 0 ELSE 1 END,
        coalesce(b.sl_ban_sau_chot, 0) DESC,
        c.gt_luc_chot DESC,
        c.spu_key`,
        p
      )
    ).rows;

    // Số mã còn tồn ở từng kho tại ngày chốt: kho không có mã tồn xấu vẫn hiện trên trang (0 mã), không bị ẩn.
    const maTonKho = perKho
      ? (
          await c.query(
            `SELECT ts.kho, count(*)::int AS so_ma_con_ton
             FROM (
               SELECT t.spu_key, ${sqlNhomKho('t.kho')} AS kho
               FROM ${fq('fact_ton_kho_moi_nhat')} t
               WHERE t.ngay = $1::date AND $2::date IS NOT NULL
                 ${sqlTonKhoScope('t')} ${khoWhereT}
               GROUP BY 1, 2
               HAVING sum(t.inventory_qty) > 0
             ) ts
             JOIN ${fq('dim_spu')} d ON d.spu_key = ts.spu_key
             WHERE coalesce(d.phan_khuc, '') <> 'Xi'
               ${sqlTonKhoDimIn('d', 'ts')}
               ${dimExtraWhere}
             GROUP BY ts.kho`,
            p
          )
        ).rows
      : [];

    const activeSnapIdx = snapshots.findIndex((s) => s.ngay_snapshot === snap);
    if (activeSnapIdx >= 0) {
      snapshots[activeSnapIdx].so_ma = allRows.length;
      snapshots[activeSnapIdx].so_ma_da_day = allRows.filter((r) => r.trang_thai_day === 'Đã đẩy').length;
    }

    const status = q.trang_thai_day && q.trang_thai_day !== 'All' ? q.trang_thai_day : 'All';
    const rows =
      status === 'Xuất hủy'
        ? allRows.filter((r) => (Number(r.sl_xuat_huy) || 0) > 0)
        : status !== 'All'
          ? allRows.filter((r) => r.trang_thai_day === status)
          : allRows;

    const khoMap = new Map();
    const khoRong = (kho) => ({
      kho,
      so_ma: 0,
      so_ma_da_day: 0,
      so_ma_chua_day: 0,
      ton_luc_chot: 0,
      gt_luc_chot: 0,
      don_chot: 0,
      sl_ban_sau_chot: 0,
      sl_day_ban: 0,
      gt_da_day: 0,
      dt_sau_chot: 0,
      ton_hien_tai: 0,
      gt_hien_tai: 0,
      sl_giam_ton: 0,
      gt_giam_ton: 0,
      so_ma_con_ton: 0,
      so_ma_xau: 0,
    });
    for (const m of maTonKho) khoMap.set(m.kho, { ...khoRong(m.kho), so_ma_con_ton: m.so_ma_con_ton });
    // so_ma_xau: đếm trước khi lọc trạng thái, để phân biệt «kho không có tồn xấu» với «lọc không ra dòng nào».
    for (const r of allRows) if (khoMap.has(r.kho)) khoMap.get(r.kho).so_ma_xau += 1;
    for (const r of rows) {
      if (!r.kho) continue;
      const cur = khoMap.get(r.kho) || khoRong(r.kho);
      cur.so_ma += 1;
      if (r.trang_thai_day === 'Đã đẩy') cur.so_ma_da_day += 1;
      else cur.so_ma_chua_day += 1;
      cur.ton_luc_chot += Number(r.ton_luc_chot) || 0;
      cur.gt_luc_chot += Number(r.gt_luc_chot) || 0;
      cur.don_chot += Number(r.don_chot) || 0;
      cur.sl_ban_sau_chot += Number(r.sl_ban_sau_chot) || 0;
      cur.sl_day_ban += Number(r.sl_day_ban) || 0;
      cur.gt_da_day += Number(r.gt_da_day) || 0;
      cur.dt_sau_chot += Number(r.dt_sau_chot) || 0;
      cur.ton_hien_tai += Number(r.ton_hien_tai) || 0;
      cur.gt_hien_tai += Number(r.gt_hien_tai) || 0;
      cur.sl_giam_ton += Number(r.sl_giam_ton) || 0;
      cur.gt_giam_ton += Number(r.gt_giam_ton) || 0;
      khoMap.set(r.kho, cur);
    }
    const byKho = [...khoMap.values()].sort((a, b) => a.kho.localeCompare(b.kho, 'vi'));

    const sumKey = (arr, k) => arr.reduce((s, r) => s + (Number(r[k]) || 0), 0);
    const so_ma = rows.length;
    const so_ma_da_day = rows.filter((r) => r.trang_thai_day === 'Đã đẩy').length;
    const ton_luc_chot = sumKey(rows, 'ton_luc_chot');
    const sl_day_ban = sumKey(rows, 'sl_day_ban');
    const daysWindow = diffDays(snap, asOf);

    const kpi = {
      so_ma,
      so_ma_da_day,
      so_ma_chua_day: so_ma - so_ma_da_day,
      ton_luc_chot,
      gt_luc_chot: sumKey(rows, 'gt_luc_chot'),
      don_chot: sumKey(rows, 'don_chot'),
      sl_ban_sau_chot: sumKey(rows, 'sl_ban_sau_chot'),
      sl_xuat_huy: sumKey(rows, 'sl_xuat_huy'),
      sl_day_ban,
      gt_da_day: sumKey(rows, 'gt_da_day'),
      dt_sau_chot: sumKey(rows, 'dt_sau_chot'),
      ton_hien_tai: sumKey(rows, 'ton_hien_tai'),
      gt_hien_tai: sumKey(rows, 'gt_hien_tai'),
      sl_giam_ton: sumKey(rows, 'sl_giam_ton'),
      gt_giam_ton: sumKey(rows, 'gt_giam_ton'),
      ngay_kiem_tra: asOf,
      ky_trong_thang: kyLabelOf(snap),
      days_window: daysWindow,
      is_30d: snap === snap30,
      ty_le_day: so_ma ? so_ma_da_day / so_ma : null,
      ty_le_day_sl: ton_luc_chot ? sl_day_ban / ton_luc_chot : null,
    };

    return {
      from,
      to,
      asOf,
      snap,
      snap30,
      snap30_du: snap30Du,
      daysWindow,
      perKho,
      snapshots,
      kpi,
      byKho: perKho ? byKho : [],
      rows,
      note: `${perKho ? `Cohort tồn xấu theo SPU × kho tại ${snap} (tồn > 0, không bán trong cửa sổ phân khúc tại kho đó; hai kho Nhật tính chung)` : `Cohort tồn xấu theo SPU, gộp mọi kho, tại ${snap} (tồn > 0, không bán trong cửa sổ phân khúc)`} — đo đẩy ${snap} → ${asOf} (${daysWindow} ngày). Chế tác: 60n chỉ khi kho chế tác + tên (CHẾ TÁC).`,
    };
  });
}

/** Mã đang tồn xấu ở cuối ngày `since` rồi bán được từ hôm sau đến hết `day`: đúng danh sách «Đã đẩy» của trang Hiệu quả đẩy tồn xấu. */
async function clearedBadStock(since, day) {
  const { snap, rows } = await dayTonXau({ from: day, to: day, ngay_snapshot: since, trang_thai_day: 'Đã đẩy' });
  if (snap !== since) throw new Error(`không có tồn kho ngày ${since} để tính tồn xấu đã đẩy`);
  if (!rows.length) return [];
  const codes = await dbQuery(`SELECT d.spu_key, d.spunew FROM ${fq('dim_spu')} d WHERE d.spu_key = ANY($1::text[])`, [rows.map((r) => r.spu_key)]);
  const codeOf = new Map(codes.rows.map((r) => [r.spu_key, r.spunew]));
  return rows
    .map((r) => ({
      code: codeOf.get(r.spu_key) || r.spu_key,
      name: r.ten_san_pham,
      warehouse: r.kho,
      qty: r.sl_ban_sau_chot,
      orders: r.don_chot,
      revenue: r.dt_sau_chot,
      remaining: r.ton_hien_tai,
    }))
    .sort((a, b) => b.revenue - a.revenue);
}

/**
 * Phễu theo 3 trục ngày POS (khác bảng/cột):
 * - Chốt (sale chốt đơn): o.ngay = ngày tạo Sapo, trừ hủy/hoàn (VN); POS = fact chốt
 * - Xuất: o.ngay_xuat trong kỳ (hàng đi / ra kho)
 * - Thành công: o.ngay_thanh_cong + đơn đã giao nhận (delivered)
 * Xuất/TC DT loại tỷ lệ dòng DV/bộ đo ni (cùng rule chốt).
 * do_theo=nhom_don: cohort đơn chốt (o.ngay ∈ kỳ) → xuất/TC đến ngày `to` (tỷ lệ ≤100%).
 */
async function pheoDoanhThu(q) {
  const { from, to } = parseRange(q);
  const doTheo = String(q.do_theo || 'phat_sinh') === 'nhom_don' ? 'nhom_don' : 'phat_sinh';
  const TUOI_OK = new Set(['0-3', '4-7', '8-14', '15-30', '>30']);
  const LEAD_OK = new Set(['0', '1', '2', '3', '4', '5', '6-9', '10-14', '15+']);
  const CAU_OK = new Set([
    'xuat_trong_ky',
    'xuat_truoc_tc_trong_ky',
    'xuat_trong_ky_chua_tc',
    'tc_trong_ky',
  ]);
  const BUOC_OK = new Set(['chot', 'xuat', 'thanh_cong']);
  const tuoiCho = TUOI_OK.has(String(q.tuoi_cho || '').trim()) ? String(q.tuoi_cho).trim() : '';
  const leadBucket = LEAD_OK.has(String(q.lead_bucket || '').trim())
    ? String(q.lead_bucket).trim()
    : '';
  const cauNoi = CAU_OK.has(String(q.cau_noi || '').trim()) ? String(q.cau_noi).trim() : '';
  const pheoBuoc = BUOC_OK.has(String(q.pheu_buoc || '').trim()) ? String(q.pheu_buoc).trim() : '';
  const hasSlice = !!(tuoiCho || leadBucket || cauNoi || pheoBuoc);
  
    const p = [from, to];
    const ff = factFilters(q, p, 'f');
    const dimKpi = ensureDimJoin(ff);

    function ageBucketSql(toRef = '$2') {
      return `CASE
        WHEN (${toRef}::date - o.ngay) <= 3 THEN '0-3'
        WHEN (${toRef}::date - o.ngay) <= 7 THEN '4-7'
        WHEN (${toRef}::date - o.ngay) <= 14 THEN '8-14'
        WHEN (${toRef}::date - o.ngay) <= 30 THEN '15-30'
        ELSE '>30'
      END`;
    }
    function leadBucketSql() {
      return `CASE
        WHEN (o.ngay_thanh_cong - o.ngay_xuat) <= 5 THEN (o.ngay_thanh_cong - o.ngay_xuat)::text
        WHEN (o.ngay_thanh_cong - o.ngay_xuat) <= 9 THEN '6-9'
        WHEN (o.ngay_thanh_cong - o.ngay_xuat) <= 14 THEN '10-14'
        ELSE '15+'
      END`;
    }

    const boDonHop = ` AND ${sqlDonKhongChiHop('o')}`;
    // Lọc theo mã/nhóm/phân khúc: chỉ tính tiền các dòng khớp lọc (không cộng món khác cùng đơn) — như Tổng quan.
    const locDong = new WeakMap(); // mảng params → điều kiện dòng, dùng lại đúng placeholder
    const tienDongLoc = (dk) => `(CASE WHEN coalesce(_odc.rev_all,0) > 0 THEN ${sqlTienGoc('o')} * coalesce((
            SELECT sum(${ODC_LINE_REV})
            FROM ${fq('fact_don_hang_ct_moi_nhat')} ct
            LEFT JOIN ${fq('dim_spu')} d ON d.spu_key = ct.spu_key
            WHERE ct.order_id = o.order_id AND ${dk} AND ${DV_LINE_OK}
          ), 0) / _odc.rev_all ELSE 0 END)`;
    const tienDon = (params) =>
      locDong.has(params) ? tienDongLoc(locDong.get(params)) : sqlOrderDtClean('o');
    // Doanh thu hoàn: đơn cũ của đơn đổi vẫn là đơn hoàn nên lấy đủ tiền, không dùng tien_goc.
    const tienHoan = (bieuThuc) => bieuThuc.replaceAll(sqlTienGoc('o'), 'o.tong_sau_giam');
    const tienDonGoc = (params) =>
      locDong.has(params) ? tienHoan(tienDongLoc(locDong.get(params))) : 'o.tong_sau_giam';
    // Tiền 1 dòng trong bảng theo SPU: chia theo giá trị dòng, cùng cách với cột DT chốt.
    const TIEN_DONG = `(CASE WHEN coalesce(_odc.rev_all,0) > 0
                       THEN ${sqlTienGoc('o')} * (${ODC_LINE_REV} / _odc.rev_all) ELSE 0 END)::float`;
    const BO_SLICE = { skipTuoi: true, skipLead: true, skipCau: true, skipBuoc: true };

    function orderExtraWhere(params, opts = {}) {
      let where = boDonHop;
      if (q.kho && q.kho !== 'All') where += ` AND o.kho = ${pushKho(params, q.kho)}`;
      if (q.trang_thai && q.trang_thai !== 'All') {
        where += ` AND o.trang_thai_ten = ${pushParams(params, q.trang_thai)}`;
      }
      const needDim =
        (q.phan_khuc && q.phan_khuc !== 'All') ||
        (q.phan_nhom && q.phan_nhom !== 'All') ||
        (q.ma_cu_moi && q.ma_cu_moi !== 'All') ||
        (q.spu && q.spu !== 'All');
      if (needDim) {
        const dimConds = [];
        if (q.spu && q.spu !== 'All') dimConds.push(`ct.spu_key = ${pushParams(params, q.spu)}`);
        if (q.phan_khuc && q.phan_khuc !== 'All') {
          dimConds.push(`d.phan_khuc = ${pushMuc(params, q.phan_khuc)}`);
        }
        if (q.phan_nhom && q.phan_nhom !== 'All') {
          dimConds.push(`d.chung_loai = ${pushMuc(params, q.phan_nhom)}`);
        }
        if (q.ma_cu_moi && q.ma_cu_moi !== 'All') {
          dimConds.push(
            `coalesce(nullif(btrim(d.ma_cu_moi),''),'Mã cũ') = ${pushParams(params, q.ma_cu_moi)}`
          );
        }
        locDong.set(params, dimConds.join(' AND '));
        where += `
          AND EXISTS (
            SELECT 1 FROM ${fq('fact_don_hang_ct_moi_nhat')} ct
            LEFT JOIN ${fq('dim_spu')} d ON d.spu_key = ct.spu_key
            WHERE ct.order_id = o.order_id AND ${dimConds.join(' AND ')}
          )`;
      }
      where += sliceExtraWhere(params, opts);
      return where;
    }

    function sliceExtraWhere(params, opts = {}) {
      let where = '';
      if (tuoiCho && !opts.skipTuoi) {
        where += `
          AND o.ngay BETWEEN $1::date AND $2::date
          AND ${sqlChotChuaXuatPred('o')}
          AND ${currentSchema() === 'vietnam' ? 'TRUE' : sqlOrderHasHangBan('o')}
          AND ${ageBucketSql('$2')} = ${pushParams(params, tuoiCho)}`;
      }
      if (leadBucket && !opts.skipLead) {
        where += `
          AND o.ngay_xuat IS NOT NULL
          AND o.ngay_thanh_cong IS NOT NULL
          AND ${sqlTcEventPred('o')}
          AND ${leadBucketSql()} = ${pushParams(params, leadBucket)}`;
      }
      if (cauNoi && !opts.skipCau) {
        if (cauNoi === 'xuat_trong_ky') {
          where += ` AND ${sqlXuatKyPred('o')}`;
        } else if (cauNoi === 'xuat_truoc_tc_trong_ky') {
          where += ` AND ${sqlTcEventPred('o')}
            AND o.ngay_xuat IS NOT NULL AND o.ngay_xuat < $1::date`;
        } else if (cauNoi === 'xuat_trong_ky_chua_tc') {
          where += ` AND ${sqlXuatKyPred('o')}
            AND NOT coalesce(${sqlTcEventPred('o')}, false)`;
        } else if (cauNoi === 'tc_trong_ky') {
          where += ` AND ${sqlTcEventPred('o')}`;
        }
      }
      if (pheoBuoc && !opts.skipBuoc) {
        if (pheoBuoc === 'chot') where += ` AND o.ngay BETWEEN $1::date AND $2::date`;
        else if (pheoBuoc === 'xuat') where += ` AND ${sqlXuatKyPred('o')}`;
        else if (pheoBuoc === 'thanh_cong') {
          where += ` AND ${sqlTcEventPred('o')}`;
        }
      }
      return where;
    }

    function shiftYmd(ymd, days) {
      const d = new Date(`${ymd}T12:00:00+07:00`);
      d.setDate(d.getDate() + days);
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      return `${y}-${m}-${day}`;
    }
    const {
      prevFrom: priorFromEarly,
      prevTo: priorToEarly,
      days: periodDaysEarly,
      label: trendCompareLabel,
    } = overviewTrendPriorRange(from, to);
    // Không chặn kỳ trước ở mốc sync: chặn làm kỳ trước ngắn hơn và trùng kỳ hiện tại → % sai.
    const dailyFromEarly = priorFromEarly < from ? priorFromEarly : from;
    const pDailyChot = [dailyFromEarly, to];
    const whereDailyChot = orderExtraWhere(pDailyChot);
    const pDailyXuat = [dailyFromEarly, to];
    const whereDailyXuat = orderExtraWhere(pDailyXuat);
    const pDailyTc = [dailyFromEarly, to];
    const whereDailyTc = orderExtraWhere(pDailyTc);
    // Nhóm đơn: chốt và xuất gồm cả đơn hủy, hoàn; chỉ thành công mới bỏ. Bảng và biểu đồ cùng điều kiện như ô KPI.
    const NHOM_BO_HUY = "o.trang_thai_ten <> 'canceled'"; // hàng trả đã có dòng trừ riêng
    const nhomXuatPred = `o.ngay BETWEEN $1::date AND $2::date AND o.ngay_xuat IS NOT NULL AND o.ngay_xuat <= $2::date`;
    const nhomTcPred = `o.ngay BETWEEN $1::date AND $2::date AND o.ngay_thanh_cong IS NOT NULL AND o.ngay_thanh_cong <= $2::date
             AND (o.ngay_xuat IS NULL OR o.ngay_thanh_cong >= o.ngay_xuat) AND ${NHOM_BO_HUY}`;
    // Biểu đồ theo ngày khi xem nhóm đơn: mỗi ngày = đơn CHỐT ngày đó, đến cuối kỳ đã xuất / thành công bao nhiêu.
    const ngayTheoNhom = doTheo === 'nhom_don' && !hasSlice;
    const cotNgayXuat = ngayTheoNhom ? 'o.ngay' : 'o.ngay_xuat';
    const cotNgayTc = ngayTheoNhom ? 'o.ngay' : 'o.ngay_thanh_cong';
    const dailyChotFact = pheuDtChotFromFact(q, doTheo, hasSlice);
    const dailyChotP = dailyChotFact
      ? dbQuery(sqlOverviewDtChotFactDaily(q, pDailyChot), pDailyChot)
      : dbQuery(
          `
      SELECT o.ngay::text AS ngay,
             coalesce(sum(${tienDon(pDailyChot)}),0)::float AS dt_chot
      FROM ${fq('fact_don_hang_moi_nhat')} o
      ${sqlJoinOrderDtClean('o')}
      WHERE o.ngay BETWEEN $1::date AND $2::date
        ${whereDailyChot}
      GROUP BY o.ngay ORDER BY o.ngay`,
          pDailyChot
        );
    const dailyXuatP = dbQuery(
      `
      SELECT ${cotNgayXuat}::text AS ngay,
             coalesce(sum(${tienXuat(tienDon(pDailyXuat))}),0)::float AS dt_xuat
      FROM ${fq('fact_don_hang_moi_nhat')} o
      ${sqlJoinOrderDtClean('o')}
      WHERE ${ngayTheoNhom ? nhomXuatPred : sqlXuatKyPred('o')} ${whereDailyXuat}
      GROUP BY ${cotNgayXuat} ORDER BY ${cotNgayXuat}`,
      pDailyXuat
    );
    const dailyTcP = dbQuery(
      `
      SELECT ${cotNgayTc}::text AS ngay,
             coalesce(sum(${tienTc(tienDon(pDailyTc))}),0)::float AS dt_thanh_cong
      FROM ${fq('fact_don_hang_moi_nhat')} o
      ${sqlJoinOrderDtClean('o')}
      WHERE ${ngayTheoNhom ? nhomTcPred : `o.ngay_thanh_cong IS NOT NULL AND ${sqlTcEventPred('o')}`} ${whereDailyTc}
      GROUP BY ${cotNgayTc} ORDER BY ${cotNgayTc}`,
      pDailyTc
    );

    // Các phần không phụ thuộc nhau: cho chạy cùng lúc với ô KPI, phía dưới mới lấy kết quả.
    // bySpu: phat_sinh = 3 trục ngày; nhom_don = cohort o.ngay ∈ kỳ
    const pSpu = [from, to];
    let whereSpuDt = '';
    let whereSpuO = '';
    if (q.kho && q.kho !== 'All') {
      const k = pushKho(pSpu, q.kho);
      whereSpuDt += ` AND f.kho = ${k}`;
      whereSpuO += ` AND o.kho = ${k}`;
    }
    if (q.trang_thai && q.trang_thai !== 'All') {
      whereSpuO += ` AND o.trang_thai_ten = ${pushParams(pSpu, q.trang_thai)}`;
    }
    if (q.spu && q.spu !== 'All') {
      const s = pushParams(pSpu, q.spu);
      whereSpuDt += ` AND f.spu_key = ${s}`;
      whereSpuO += ` AND ct.spu_key = ${s}`;
    }
    const dimSpuJoin = ` LEFT JOIN ${fq('dim_spu')} d ON d.spu_key = x.spu_key`;
    let dimSpuWhere = '';
    if (q.phan_khuc && q.phan_khuc !== 'All') {
      dimSpuWhere += ` AND d.phan_khuc = ${pushMuc(pSpu, q.phan_khuc)}`;
    }
    if (q.phan_nhom && q.phan_nhom !== 'All') {
      dimSpuWhere += ` AND d.chung_loai = ${pushMuc(pSpu, q.phan_nhom)}`;
    }
    if (q.ma_cu_moi && q.ma_cu_moi !== 'All') {
      dimSpuWhere += ` AND coalesce(nullif(btrim(d.ma_cu_moi),''),'Mã cũ') = ${pushParams(pSpu, q.ma_cu_moi)}`;
    }

    if (hasSlice) {
      whereSpuO += sliceExtraWhere(pSpu);
    }
    const xuatSpuPred =
      tuoiCho || cauNoi === 'xuat_trong_ky_chua_tc'
        ? `FALSE`
        : doTheo === 'nhom_don'
          ? (hasSlice ? `o.ngay BETWEEN $1::date AND $2::date AND o.ngay_xuat IS NOT NULL AND o.ngay_xuat <= $2::date` : nhomXuatPred)
          : `${sqlXuatKyPred('o')}`;
    const tcSpuPred =
      tuoiCho || cauNoi === 'xuat_trong_ky_chua_tc'
        ? `FALSE`
        : doTheo === 'nhom_don'
          ? (hasSlice ? `o.ngay BETWEEN $1::date AND $2::date AND o.ngay_thanh_cong IS NOT NULL AND o.ngay_thanh_cong <= $2::date` : nhomTcPred)
          : sqlTcEventPred('o');
    // Nối thêm chuỗi rỗng của mã đơn để database lọc đơn theo ngày trước, rồi mới soi tên / loại từng mã (không soi cả 200 nghìn dòng).
    const maSauDon = 'ct.spu_key || left(o.order_id, 0)';
    const chotSpuCte =
      doTheo === 'nhom_don' || hasSlice
        ? `
      chot AS (
        SELECT z.spu_key,
               coalesce(sum(z.dt_line),0)::float AS dt_chot,
               count(DISTINCT z.order_id) FILTER (WHERE z.dem_don)::int AS don_chot,
               coalesce(sum(z.sl),0)::float AS sl_chot,
               min(z.ngay) FILTER (WHERE z.dem_don) AS ngay_cho
        FROM (
          SELECT ct.spu_key, o.order_id, o.dem_don, o.ngay,
                 CASE WHEN ${sqlSanHuyPred('o')} THEN 0 ELSE coalesce(ct.so_luong, 0) END::float AS sl,
                 ${TIEN_DONG} AS dt_line
          FROM ${fq('fact_don_hang_ct_moi_nhat')} ct
          JOIN ${fq('fact_don_hang_moi_nhat')} o ON o.order_id = ct.order_id
          ${sqlJoinOrderDtClean('o')}
          LEFT JOIN ${fq('dim_spu')} d ON d.spu_key = ${maSauDon}
          WHERE o.ngay BETWEEN $1::date AND $2::date ${whereSpuO}
            AND ct.spu_key IS NOT NULL AND btrim(ct.spu_key) <> ''
            ${notDichVuDt('d')}
            AND NOT ${sqlLaHopQuaPred('ct', 'd')}
        ) z
        GROUP BY z.spu_key
      )`
        : `
      chot AS (
        SELECT f.spu_key,
               sum(f.order_revenue_vnd)::float AS dt_chot,
               sum(f.don_chot)::float AS don_chot,
               sum(f.so_luong_chot)::float AS sl_chot
        FROM ${sqlNguonDtTheoMa(['$1', '$2'], q)} f
        LEFT JOIN ${fq('dim_spu')} d ON d.spu_key = f.spu_key
        WHERE f.ngay BETWEEN $1::date AND $2::date ${whereSpuDt}
          ${notDichVuDt('d')}
        GROUP BY f.spu_key
      )`;

    const bySpuSql = `
      WITH ${chotSpuCte},
      xuat AS (
        SELECT z.spu_key,
               coalesce(sum(z.dt_line),0)::float AS dt_xuat,
               count(DISTINCT z.order_id)::int AS don_xuat
        FROM (
          SELECT ct.spu_key, o.order_id,
                 ${tienXuat(TIEN_DONG)} AS dt_line
          FROM ${fq('fact_don_hang_ct_moi_nhat')} ct
          JOIN ${fq('fact_don_hang_moi_nhat')} o ON o.order_id = ct.order_id
          ${sqlJoinOrderDtClean('o')}
          LEFT JOIN ${fq('dim_spu')} d ON d.spu_key = ${maSauDon}
          WHERE ${xuatSpuPred} ${whereSpuO}
            AND ct.spu_key IS NOT NULL AND btrim(ct.spu_key) <> ''
            ${notDichVuDt('d')}
            AND NOT ${sqlLaHopQuaPred('ct', 'd')}
        ) z
        GROUP BY z.spu_key
      ),
      tc AS (/*tc*/
        SELECT z.spu_key,
               coalesce(sum(z.dt_line),0)::float AS dt_thanh_cong,
               count(DISTINCT z.order_id) FILTER (WHERE z.dem)::int AS don_thanh_cong
        FROM (
          SELECT ct.spu_key, o.order_id, ${sqlDemTc('o')} AS dem,
                 ${tienTc(TIEN_DONG)} AS dt_line
          FROM ${fq('fact_don_hang_ct_moi_nhat')} ct
          JOIN ${fq('fact_don_hang_moi_nhat')} o ON o.order_id = ct.order_id
          ${sqlJoinOrderDtClean('o')}
          LEFT JOIN ${fq('dim_spu')} d ON d.spu_key = ${maSauDon}
          WHERE ${tcSpuPred} ${whereSpuO}
            AND ct.spu_key IS NOT NULL AND btrim(ct.spu_key) <> ''
            ${notDichVuDt('d')}
            AND NOT ${sqlLaHopQuaPred('ct', 'd')}
        ) z
        GROUP BY z.spu_key
      /*het tc*/),
      hoan AS (
        SELECT z.spu_key,
               coalesce(sum(z.dt_line),0)::float AS dt_hoan,
               count(DISTINCT z.order_id)::int AS don_hoan
        FROM (
          SELECT ct.spu_key, o.order_id,
                 ${tienHoan(TIEN_DONG)} AS dt_line
          FROM ${fq('fact_don_hang_ct_moi_nhat')} ct
          JOIN ${fq('fact_don_hang_moi_nhat')} o ON o.order_id = ct.order_id
          ${sqlJoinOrderDtClean('o')}
          LEFT JOIN ${fq('dim_spu')} d ON d.spu_key = ${maSauDon}
          WHERE ${sqlHoanAllTrongKyPred('o', '$1', '$2')} ${whereSpuO}
            AND ct.spu_key IS NOT NULL AND btrim(ct.spu_key) <> ''
            ${notDichVuDt('d')}
            AND NOT ${sqlLaHopQuaPred('ct', 'd')}
        ) z
        GROUP BY z.spu_key
      ),
      wait AS (
        SELECT z.spu_key, count(DISTINCT z.order_id)::int AS don_waitting
        FROM (
          SELECT ct.spu_key, o.order_id
          FROM ${fq('fact_don_hang_ct_moi_nhat')} ct
          JOIN ${fq('fact_don_hang_moi_nhat')} o ON o.order_id = ct.order_id
          LEFT JOIN ${fq('dim_spu')} d ON d.spu_key = ${maSauDon}
          WHERE o.ngay BETWEEN $1::date AND $2::date ${whereSpuO}
            AND ${sqlDonChoHangPred('o')}
            AND ct.spu_key IS NOT NULL AND btrim(ct.spu_key) <> ''
            ${notDichVuDt('d')}
            AND NOT ${sqlLaHopQuaPred('ct', 'd')}
        ) z
        GROUP BY z.spu_key
      ),
      po AS (
        SELECT po.spu_key,
               sum(po.so_luong_con_thieu)::float AS dang_ve
        FROM ${fq('fact_po_moi_nhat')} po
        WHERE coalesce(po.so_luong_con_thieu,0) > 0
          AND po.spu_key IS NOT NULL
        GROUP BY po.spu_key
      ),
      x AS (
        SELECT coalesce(c.spu_key, xu.spu_key, tc.spu_key, h.spu_key, w.spu_key) AS spu_key,
               coalesce(c.dt_chot,0)::float AS dt_chot,
               coalesce(c.don_chot,0)::float AS don_chot,
               coalesce(c.sl_chot,0)::float AS sl_chot,
               coalesce(xu.dt_xuat,0)::float AS dt_xuat,
               coalesce(xu.don_xuat,0)::int AS don_xuat,
               coalesce(tc.dt_thanh_cong,0)::float AS dt_thanh_cong,
               coalesce(tc.don_thanh_cong,0)::int AS don_thanh_cong,
               coalesce(h.dt_hoan,0)::float AS dt_hoan,
               coalesce(h.don_hoan,0)::int AS don_hoan,
               coalesce(w.don_waitting,0)::int AS don_waitting,
               coalesce(po.dang_ve,0)::float AS dang_ve
        FROM chot c
        FULL OUTER JOIN xuat xu ON xu.spu_key = c.spu_key
        FULL OUTER JOIN tc ON tc.spu_key = coalesce(c.spu_key, xu.spu_key)
        FULL OUTER JOIN hoan h ON h.spu_key = coalesce(c.spu_key, xu.spu_key, tc.spu_key)
        FULL OUTER JOIN wait w ON w.spu_key = coalesce(c.spu_key, xu.spu_key, tc.spu_key, h.spu_key)
        LEFT JOIN po ON po.spu_key = coalesce(c.spu_key, xu.spu_key, tc.spu_key, h.spu_key, w.spu_key)
      )
      SELECT x.spu_key,
             coalesce(d.ten_san_pham,'') AS ten_san_pham,
             coalesce(d.phan_khuc,'') AS phan_khuc,
             x.dt_chot, x.don_chot, x.sl_chot, x.dt_xuat, x.don_xuat,
             x.dt_thanh_cong, x.don_thanh_cong, x.dt_hoan, x.don_hoan,
             CASE WHEN x.don_chot = 0 THEN NULL ELSE x.don_thanh_cong::float / x.don_chot END AS ty_le_tc,
             (x.don_waitting > 0 AND x.dang_ve > 0) AS cho_hang_po
             ${tuoiCho ? `, ($2::date - c.ngay_cho)::int AS cho_ngay` : ''}
      FROM x
      ${tuoiCho ? 'LEFT JOIN chot c ON c.spu_key = x.spu_key' : ''}
      ${dimSpuJoin}
      WHERE 1=1 ${dimSpuWhere}
        AND ${
          tuoiCho
            ? `(coalesce(x.dt_chot,0) <> 0 OR coalesce(x.sl_chot,0) <> 0)`
            : `(x.dt_chot <> 0 OR x.dt_xuat <> 0 OR x.dt_thanh_cong <> 0 OR x.dt_hoan <> 0 OR x.don_waitting > 0)`
        }
        ${tuoiCho ? `${notDichVuDt('d')}` : ''}
      ORDER BY x.dt_chot DESC NULLS LAST, x.dt_xuat DESC NULLS LAST, x.dt_thanh_cong DESC NULLS LAST, x.spu_key
      LIMIT 200`;

    const pKhoDt = [from, to];
    const ffKho = factFilters(q, pKhoDt, 'f');
    const dimKho = ensureDimJoin(ffKho);

    let chotByKhoSql;
    let chotByKhoParams;
    // Global, không lọc trạng thái: DT theo kho lấy cùng nguồn với ô KPI (fact_doanh_thu). VN tính theo đơn, vì đơn trả hết hàng
    // có số lượng 0 nên chia theo dòng sẽ hụt tiền.
    const khoTheoDon =
      (doTheo === 'nhom_don' || currentSchema() === 'vietnam') &&
      !(currentSchema() === 'global' && !(q.trang_thai && q.trang_thai !== 'All'));
    if (khoTheoDon) {
      const pKhoChot = [from, to];
      const whereKhoChot = orderExtraWhere(pKhoChot, BO_SLICE);
      chotByKhoParams = pKhoChot;
      chotByKhoSql = `
        SELECT o.kho,
               coalesce(sum(${tienDon(pKhoChot)}),0)::float AS dt_chot,
               count(*) FILTER (WHERE o.dem_don)::int AS don_chot
        FROM ${fq('fact_don_hang_moi_nhat')} o
        ${sqlJoinOrderDtClean('o')}
        WHERE o.ngay BETWEEN $1::date AND $2::date
          ${whereKhoChot}
        GROUP BY o.kho`;
    } else {
      chotByKhoParams = pKhoDt;
      chotByKhoSql = `
        SELECT f.kho,
               sum(f.order_revenue_vnd)::float AS dt_chot
        FROM ${sqlNguonDtTheoMa(['$1', '$2'], q)} f
        ${dimKho.join}
        WHERE f.ngay BETWEEN $1::date AND $2::date ${ffKho.where}
          ${notDichVuDt(dimKho.dim)}
        GROUP BY f.kho`;
    }

    const pKhoXuat = [from, to];
    const whereKhoXuat = orderExtraWhere(pKhoXuat, BO_SLICE);
    const khoXuatPred =
      doTheo === 'nhom_don'
        ? nhomXuatPred
        : `${sqlXuatKyPred('o')}`;

    const pKhoTc = [from, to];
    const whereKhoTc = orderExtraWhere(pKhoTc, BO_SLICE);
    const khoTcPred =
      doTheo === 'nhom_don'
        ? nhomTcPred
        : sqlTcEventPred('o');

    const pKhoHoan = [from, to];
    const whereKhoHoan = orderExtraWhere(pKhoHoan, BO_SLICE);

    // Theo ngày phát sinh: đếm mỗi đơn một lần (cộng theo mã sẽ đếm trùng đơn mua nhiều mã), cùng điều kiện ô KPI.
    const pKhoDon = [from, to];
    const whereKhoDon = orderExtraWhere(pKhoDon, BO_SLICE);

    const spuKhoP = chayTruoc(Promise.all([
      dbQuery(bySpuSql, pSpu),
      dbQuery(chotByKhoSql, chotByKhoParams),
      khoTheoDon
        ? { rows: [] }
        : dbQuery(
            `
      SELECT o.kho, count(*) FILTER (WHERE o.dem_don)::int AS don_chot
      FROM ${fq('fact_don_hang_moi_nhat')} o
      WHERE o.ngay BETWEEN $1::date AND $2::date
        ${whereKhoDon}
      GROUP BY o.kho`,
            pKhoDon
          ),
      dbQuery(
        `
      SELECT o.kho,
             coalesce(sum(${tienXuat(tienDon(pKhoXuat))}),0)::float AS dt_xuat,
             count(*)::int AS don_xuat
      FROM ${fq('fact_don_hang_moi_nhat')} o
      ${sqlJoinOrderDtClean('o')}
      WHERE ${khoXuatPred} ${whereKhoXuat}
      GROUP BY o.kho`,
        pKhoXuat
      ),
      dbQuery(
        `
      SELECT o.kho,
             coalesce(sum(${tienTc(tienDon(pKhoTc))}),0)::float AS dt_thanh_cong,
             count(*) FILTER (WHERE ${sqlDemTc('o')})::int AS don_thanh_cong
      FROM ${fq('fact_don_hang_moi_nhat')} o
      ${sqlJoinOrderDtClean('o')}
      WHERE ${khoTcPred} ${whereKhoTc}
      GROUP BY o.kho`,
        pKhoTc
      ),
      dbQuery(
        `
      SELECT o.kho,
             coalesce(sum(${tienDonGoc(pKhoHoan)}),0)::float AS dt_hoan,
             count(*)::int AS don_hoan
      FROM ${fq('fact_don_hang_moi_nhat')} o
      ${sqlJoinOrderDtClean('o')}
      WHERE ${sqlHoanAllTrongKyPred('o', '$1', '$2')} ${whereKhoHoan}
      GROUP BY o.kho`,
        pKhoHoan
      ),
    ]));
    const pChua = [from, to];
    const whereChuaChart = orderExtraWhere(pChua, { skipTuoi: true });
    let tuoiStatusExtra = '';
    if (tuoiCho) {
      tuoiStatusExtra = ` AND ${ageBucketSql('$2')} = ${pushParams(pChua, tuoiCho)}`;
    }
    const pChuaAge = [from, to];
    const whereChuaAge = orderExtraWhere(pChuaAge, { skipTuoi: true });
    const chuaP = chayTruoc(Promise.all([
      dbQuery(
        `
      SELECT o.trang_thai_ten AS trang_thai,
             count(*) FILTER (WHERE o.dem_don)::int AS don,
             coalesce(sum(${tienDon(pChua)}),0)::float AS dt
      FROM ${fq('fact_don_hang_moi_nhat')} o
      ${sqlJoinOrderDtClean('o')}
      WHERE o.ngay BETWEEN $1::date AND $2::date ${whereChuaChart}
        AND ${sqlChotChuaXuatPred('o')}
        AND ${currentSchema() === 'vietnam' ? 'TRUE' : sqlOrderHasHangBan('o')}
        ${tuoiStatusExtra}
      GROUP BY 1
      ORDER BY don DESC`,
        pChua
      ),
      dbQuery(
        `
      SELECT
        ${ageBucketSql('$2')} AS bucket,
        count(*) FILTER (WHERE o.dem_don)::int AS don,
        coalesce(sum(${tienDon(pChuaAge)}),0)::float AS dt
      FROM ${fq('fact_don_hang_moi_nhat')} o
      ${sqlJoinOrderDtClean('o')}
      WHERE o.ngay BETWEEN $1::date AND $2::date ${whereChuaAge}
        AND ${sqlChotChuaXuatPred('o')}
        AND ${currentSchema() === 'vietnam' ? 'TRUE' : sqlOrderHasHangBan('o')}
      GROUP BY 1`,
        pChuaAge
      ),
    ]));
    const pLead = [from, to];
    const whereLead = orderExtraWhere(pLead, { skipLead: true, skipCau: true, skipBuoc: true, skipTuoi: true });
    const leadPred =
      doTheo === 'nhom_don'
        ? `o.ngay BETWEEN $1::date AND $2::date
           AND o.ngay_xuat IS NOT NULL
           AND o.ngay_thanh_cong IS NOT NULL
           AND ${sqlDemTc('o')}
           AND o.ngay_thanh_cong <= $2::date`
        : `${sqlTcEventPred('o')}
           AND ${sqlDemTc('o')}
           AND o.ngay_xuat IS NOT NULL`;

    let bridgeP = Promise.resolve(null);
    let splitP = Promise.resolve(null);
    if (doTheo === 'phat_sinh' && !tuoiCho) {
      const pBridge = [from, to];
      const whereBridge = orderExtraWhere(pBridge, { skipCau: true, skipLead: true, skipBuoc: true });
      bridgeP = dbQuery(
        `
        SELECT
          coalesce(sum(${tienXuat(tienDon(pBridge))}) FILTER (
            WHERE ${sqlXuatKyPred('o')}
          ),0)::float AS dt_xuat_trong_ky,
          count(*) FILTER (
            WHERE ${sqlXuatKyPred('o')}
          )::int AS don_xuat_trong_ky,
          coalesce(sum(${tienTc(tienDon(pBridge))}) FILTER (
            WHERE ${sqlTcEventPred('o')}
              AND o.ngay_xuat IS NOT NULL AND o.ngay_xuat < $1::date
          ),0)::float AS dt_xuat_truoc_tc_trong_ky,
          count(*) FILTER (
            WHERE ${sqlTcEventPred('o')}
              AND o.ngay_xuat IS NOT NULL AND o.ngay_xuat < $1::date
          )::int AS don_xuat_truoc_tc_trong_ky,
          coalesce(sum(${tienXuat(tienDon(pBridge))}) FILTER (
            WHERE ${sqlXuatKyPred('o')}
              AND NOT coalesce(${sqlTcEventPred('o')}, false)
          ),0)::float AS dt_xuat_trong_ky_chua_tc,
          count(*) FILTER (
            WHERE ${sqlXuatKyPred('o')}
              AND NOT coalesce(${sqlTcEventPred('o')}, false)
          )::int AS don_xuat_trong_ky_chua_tc,
          coalesce(sum(${tienTc(tienDon(pBridge))}) FILTER (
            WHERE ${sqlTcEventPred('o')}
          ),0)::float AS dt_tc_trong_ky,
          count(*) FILTER (
            WHERE ${sqlDemTc('o')} AND ${sqlTcEventPred('o')}
          )::int AS don_tc_trong_ky,
          coalesce(-sum(${tienTc(tienDon(pBridge))}) FILTER (WHERE o.la_tra AND ${sqlTcEventPred('o')}),0)::float AS dt_khach_tra,
          count(DISTINCT o.system_id) FILTER (WHERE o.la_tra AND ${sqlTcEventPred('o')})::int AS don_khach_tra
        FROM ${fq('fact_don_hang_moi_nhat')} o
        ${sqlJoinOrderDtClean('o')}
        WHERE (o.ngay BETWEEN $1::date AND $2::date
            OR ${sqlXuatKyPred('o')}
            OR o.ngay_thanh_cong BETWEEN $1::date AND $2::date) ${whereBridge}`,
        pBridge
      ).then((r) => r.rows[0]);

      const pSplit = [from, to];
      const whereSplit = orderExtraWhere(pSplit, { skipCau: true, skipLead: true, skipBuoc: true });
      splitP = dbQuery(
        `
        SELECT
          coalesce(sum(${tienDon(pSplit)}) FILTER (
            WHERE o.ngay BETWEEN $1::date AND $2::date
          ),0)::float AS dt_chot_don,
          count(*) FILTER (
            WHERE o.dem_don AND o.ngay BETWEEN $1::date AND $2::date
          )::int AS don_chot_don,
          coalesce(sum(${tienDon(pSplit)}) FILTER (
            WHERE o.ngay BETWEEN $1::date AND $2::date
              AND (o.ngay_xuat IS NULL OR o.ngay_xuat > $2::date)
          ),0)::float AS dt_chua_xuat_ky,
          count(*) FILTER (
            WHERE o.dem_don AND o.ngay BETWEEN $1::date AND $2::date
              AND (o.ngay_xuat IS NULL OR o.ngay_xuat > $2::date)
          )::int AS don_chua_xuat_ky,
          coalesce(sum(${tienXuat(tienDon(pSplit))}) FILTER (
            WHERE ${sqlXuatKyPred('o')}
              AND o.ngay BETWEEN $1::date AND $2::date
          ),0)::float AS dt_xuat_tu_chot_ky,
          count(*) FILTER (
            WHERE ${sqlXuatKyPred('o')}
              AND o.ngay BETWEEN $1::date AND $2::date
          )::int AS don_xuat_tu_chot_ky,
          coalesce(sum(${tienXuat(tienDon(pSplit))}) FILTER (
            WHERE ${sqlXuatKyPred('o')}
              AND o.ngay < $1::date
          ),0)::float AS dt_xuat_chot_truoc,
          count(*) FILTER (
            WHERE ${sqlXuatKyPred('o')}
              AND o.ngay < $1::date
          )::int AS don_xuat_chot_truoc,
          coalesce(sum(${tienTc(tienDon(pSplit))}) FILTER (
            WHERE ${sqlTcEventPred('o')}
              AND ${sqlXuatKyPred('o')}
          ),0)::float AS dt_tc_tu_xuat_ky,
          count(*) FILTER (
            WHERE ${sqlTcEventPred('o')}
              AND ${sqlXuatKyPred('o')}
          )::int AS don_tc_tu_xuat_ky,
          coalesce(sum(${tienTc(tienDon(pSplit))}) FILTER (
            WHERE ${sqlTcEventPred('o')}
              AND o.ngay_xuat IS NOT NULL AND o.ngay_xuat < $1::date
          ),0)::float AS dt_tc_xuat_truoc,
          count(*) FILTER (
            WHERE ${sqlTcEventPred('o')}
              AND o.ngay_xuat IS NOT NULL AND o.ngay_xuat < $1::date
          )::int AS don_tc_xuat_truoc
        FROM ${fq('fact_don_hang_moi_nhat')} o
        ${sqlJoinOrderDtClean('o')}
        WHERE (o.ngay BETWEEN $1::date AND $2::date
            OR ${sqlXuatKyPred('o')}
            OR o.ngay_thanh_cong BETWEEN $1::date AND $2::date) ${whereSplit}`,
        pSplit
      ).then((r) => r.rows[0]);
    }

    const leadP = chayTruoc(Promise.all([
      bridgeP,
      splitP,
      dbQuery(
        `
      SELECT
        count(*)::int AS don_total,
        coalesce(
          percentile_cont(0.5) WITHIN GROUP (ORDER BY (o.ngay_thanh_cong - o.ngay_xuat)),
          0
        )::float AS median_days,
        CASE WHEN count(*) = 0 THEN NULL
             ELSE count(*) FILTER (
               WHERE (o.ngay_thanh_cong - o.ngay_xuat) <= 2
             )::float / count(*)::float
        END AS pct_le_2,
        CASE WHEN count(*) = 0 THEN NULL
             ELSE count(*) FILTER (
               WHERE (o.ngay_thanh_cong - o.ngay_xuat) <= 5
             )::float / count(*)::float
        END AS pct_le_5,
        count(*) FILTER (
          WHERE (o.ngay_thanh_cong - o.ngay_xuat) >= 6
        )::int AS don_ge_6
      FROM ${fq('fact_don_hang_moi_nhat')} o
      WHERE ${leadPred} ${whereLead}`,
        pLead
      ).then((r) => r.rows[0]),
      dbQuery(
        `
      SELECT
        CASE
          WHEN (o.ngay_thanh_cong - o.ngay_xuat) <= 5
            THEN (o.ngay_thanh_cong - o.ngay_xuat)::text
          WHEN (o.ngay_thanh_cong - o.ngay_xuat) <= 9 THEN '6-9'
          WHEN (o.ngay_thanh_cong - o.ngay_xuat) <= 14 THEN '10-14'
          ELSE '15+'
        END AS bucket,
        count(*)::int AS don,
        coalesce(sum(${tienTc(tienDonGoc(pLead))}),0)::float AS dt
      FROM ${fq('fact_don_hang_moi_nhat')} o
      ${sqlJoinOrderDtClean('o')}
      WHERE ${leadPred} ${whereLead}
      GROUP BY 1`,
        pLead
      ).then((r) => r.rows),
    ]));


    let dtChot = 0;
    let donChot = 0;
    let dtXuat = 0;
    let donXuat = 0;
    let dtTc = 0;
    let donTc = 0;
    let dtHoan = 0;
    let donHoan = 0;

    if (hasSlice) {
      const pFocus = [from, to];
      const whereFocus = orderExtraWhere(pFocus);
      const focusTc = !tuoiCho && (['tc_trong_ky', 'xuat_truoc_tc_trong_ky'].includes(cauNoi) || leadBucket || pheoBuoc === 'thanh_cong');
      const focusXuat = !tuoiCho && !focusTc && (/^xuat_trong_ky/.test(cauNoi || '') || pheoBuoc === 'xuat');
      const tienFocus = tienDon(pFocus);
      const focus = (
        await dbQuery(
          `
        SELECT
          coalesce(sum(${focusTc ? tienTc(tienFocus) : focusXuat ? tienXuat(tienFocus) : tienFocus}),0)::float AS dt,
          count(*) FILTER (WHERE ${focusTc ? sqlDemTc('o') : focusXuat ? 'TRUE' : 'o.dem_don'})::int AS don
        FROM ${fq('fact_don_hang_moi_nhat')} o
        ${sqlJoinOrderDtClean('o')}
        WHERE 1=1 ${whereFocus}`,
          pFocus
        )
      ).rows[0];
      const dt = focus?.dt || 0;
      const don = focus?.don || 0;
      if (tuoiCho) {
        dtChot = dt;
        donChot = don;
      } else if (cauNoi === 'xuat_trong_ky_chua_tc') {
        dtXuat = dt;
        donXuat = don;
        dtChot = dt;
        donChot = don;
      } else if (cauNoi === 'xuat_trong_ky' || pheoBuoc === 'xuat') {
        dtXuat = dt;
        donXuat = don;
        dtChot = dt;
        donChot = don;
      } else if (
        cauNoi === 'tc_trong_ky' ||
        cauNoi === 'xuat_truoc_tc_trong_ky' ||
        leadBucket ||
        pheoBuoc === 'thanh_cong'
      ) {
        dtTc = dt;
        donTc = don;
        dtXuat = dt;
        donXuat = don;
        dtChot = dt;
        donChot = don;
      } else {
        dtChot = dt;
        donChot = don;
      }
    } else if (doTheo === 'nhom_don') {
      const pCohort = [from, to];
      const whereCohort = orderExtraWhere(pCohort);
      const cohort = (
        await dbQuery(
          `
        SELECT
          coalesce(sum(${tienDon(pCohort)}),0)::float AS dt_chot,
          count(*) FILTER (WHERE o.dem_don)::int AS don_chot,
          coalesce(sum(${tienXuat(tienDon(pCohort))}) FILTER (
            WHERE o.ngay_xuat IS NOT NULL AND o.ngay_xuat <= $2::date
          ),0)::float AS dt_xuat,
          count(*) FILTER (
            WHERE o.ngay_xuat IS NOT NULL AND o.ngay_xuat <= $2::date
          )::int AS don_xuat,
          coalesce(sum(${tienTc(tienDon(pCohort))}) FILTER (
            WHERE ${NHOM_BO_HUY} AND o.ngay_thanh_cong IS NOT NULL
              AND o.ngay_thanh_cong <= $2::date
              AND (o.ngay_xuat IS NULL OR o.ngay_thanh_cong >= o.ngay_xuat)
          ),0)::float AS dt_thanh_cong,
          count(*) FILTER (
            WHERE ${sqlDemTc('o')} AND ${NHOM_BO_HUY} AND o.ngay_thanh_cong IS NOT NULL
              AND o.ngay_thanh_cong <= $2::date
              AND (o.ngay_xuat IS NULL OR o.ngay_thanh_cong >= o.ngay_xuat)
          )::int AS don_thanh_cong,
          coalesce(sum(${tienHoan(tienDon(pCohort))}) FILTER (
            WHERE ${sqlHoanAllTrongKyPred('o', '$1', '$2')}
          ),0)::float AS dt_hoan,
          count(*) FILTER (
            WHERE ${sqlHoanAllTrongKyPred('o', '$1', '$2')}
          )::int AS don_hoan
        FROM ${fq('fact_don_hang_moi_nhat')} o
        ${sqlJoinOrderDtClean('o')}
        WHERE o.ngay BETWEEN $1::date AND $2::date
          ${whereCohort}`,
          pCohort
        )
      ).rows[0];
      dtChot = cohort?.dt_chot || 0;
      donChot = cohort?.don_chot || 0;
      // Chốt trong kỳ là một tập đơn (o.ngay) — không đổi theo trục xuất/TC.
      // Global: cùng fact_doanh_thu như chế độ ngày phát sinh (trừ hộp/DV đúng dòng).
      if (currentSchema() === 'global' && !hasSlice && !(q.trang_thai && q.trang_thai !== 'All')) {
        const factChot = sqlOverviewDtChotFactAgg(q, [from, to]);
        dtChot = (await dbQuery(factChot.sql, factChot.params)).rows[0]?.dt || 0;
      }
      dtXuat = cohort?.dt_xuat || 0;
      donXuat = cohort?.don_xuat || 0;
      dtTc = cohort?.dt_thanh_cong || 0;
      donTc = cohort?.don_thanh_cong || 0;
      dtHoan = cohort?.dt_hoan || 0;
      donHoan = cohort?.don_hoan || 0;
    } else {
      const pXuat = [from, to];
      const whereXuat = orderExtraWhere(pXuat);
      const pTcQ = [from, to];
      const whereTc = orderExtraWhere(pTcQ);
      const pHoan = [from, to];
      const whereHoan = orderExtraWhere(pHoan);
      const pChotDt = [from, to];
      const whereChot = orderExtraWhere(pChotDt);
      const factChotQ = pheuDtChotFromFact(q, doTheo, hasSlice)
        ? sqlOverviewDtChotFactAgg(q, [from, to])
        : null;
      const [chotRes, chotDonRes, xuatRes, thanhCongRes, hoanRes] = await Promise.all([
        factChotQ
          ? dbQuery(factChotQ.sql, factChotQ.params)
          : dbQuery(
              `
        SELECT coalesce(sum(${tienDon(pChotDt)}),0)::float AS dt
        FROM ${fq('fact_don_hang_moi_nhat')} o
        ${sqlJoinOrderDtClean('o')}
        WHERE o.ngay BETWEEN $1::date AND $2::date
          ${whereChot}`,
              pChotDt
            ),
        dbQuery(
          `
        SELECT count(*) FILTER (WHERE o.dem_don)::int AS don
        FROM ${fq('fact_don_hang_moi_nhat')} o
        WHERE o.ngay BETWEEN $1::date AND $2::date
          ${whereChot}`,
          pChotDt
        ),
        dbQuery(
          `
        SELECT coalesce(sum(${tienXuat(tienDon(pXuat))}),0)::float AS dt,
               count(*)::int AS don
        FROM ${fq('fact_don_hang_moi_nhat')} o
        ${sqlJoinOrderDtClean('o')}
        WHERE o.ngay_xuat IS NOT NULL
          AND ${sqlXuatKyPred('o')} ${whereXuat}`,
          pXuat
        ),
        dbQuery(
          `
        SELECT coalesce(sum(${tienTc(tienDon(pTcQ))}),0)::float AS dt,
               count(*) FILTER (WHERE ${sqlDemTc('o')})::int AS don
        FROM ${fq('fact_don_hang_moi_nhat')} o
        ${sqlJoinOrderDtClean('o')}
        WHERE ${sqlTcPred('o', '$1', '$2')} ${whereTc}`,
          pTcQ
        ),
        dbQuery(
          `
        SELECT coalesce(sum(${tienDonGoc(pHoan)}),0)::float AS dt,
               count(*)::int AS don
        FROM ${fq('fact_don_hang_moi_nhat')} o
        ${sqlJoinOrderDtClean('o')}
        WHERE ${sqlHoanAllTrongKyPred('o', '$1', '$2')} ${whereHoan}`,
          pHoan
        ),
      ]);

      const chotRow = chotRes.rows[0];
      dtChot = chotRow?.dt || 0;
      donChot = chotDonRes.rows[0]?.don || 0;
      const xuat = xuatRes.rows[0];
      const thanhCong = thanhCongRes.rows[0];
      const hoan = hoanRes.rows[0];
      dtXuat = xuat?.dt || 0;
      donXuat = xuat?.don || 0;
      dtTc = thanhCong?.dt || 0;
      donTc = thanhCong?.don || 0;
      dtHoan = hoan?.dt || 0;
      donHoan = hoan?.don || 0;
    }

    const kpi = {
      dt_chot: dtChot,
      don_chot: donChot,
      dt_xuat: dtXuat,
      don_xuat: donXuat,
      dt_thanh_cong: dtTc,
      don_thanh_cong: donTc,
      ty_le_xuat_chot: dtChot ? dtXuat / dtChot : null,
      ty_le_tc_xuat: dtXuat ? dtTc / dtXuat : null,
      ty_le_xuat_chot_don: donChot ? donXuat / donChot : null,
      ty_le_tc_xuat_don: donXuat ? donTc / donXuat : null,
      dt_hoan: dtHoan,
      don_hoan: donHoan,
    };

    const pct = (a, b) => (b ? a / b : null);
    const funnel = [
      {
        key: 'chot',
        label: 'DT chốt',
        dt: dtChot,
        don: donChot,
        pct_tren: 1,
        roi_dt: null,
        roi_don: null,
      },
      {
        key: 'xuat',
        label: 'Xuất',
        dt: dtXuat,
        don: donXuat,
        pct_tren: pct(dtXuat, dtChot),
        roi_dt: Math.max(0, dtChot - dtXuat),
        roi_don: Math.max(0, donChot - donXuat),
      },
      {
        key: 'thanh_cong',
        label: 'Thành công',
        dt: dtTc,
        don: donTc,
        pct_tren: pct(dtTc, dtXuat),
        roi_dt: Math.max(0, dtXuat - dtTc),
        roi_don: Math.max(0, donXuat - donTc),
      },
    ];

    const periodDays = periodDaysEarly;
    const priorTo = priorToEarly;
    const priorFrom = priorFromEarly;
    const [dailyChotRes, dailyXuatRes, dailyTcRes] = await Promise.all([
      dailyChotP,
      dailyXuatP,
      dailyTcP,
    ]);
    const dailyChot = dailyChotRes.rows;
    const dailyXuat = dailyXuatRes.rows;
    const dailyTc = dailyTcRes.rows;

    const dayMap = new Map();
    for (const r of dailyChot) dayMap.set(r.ngay, { ngay: r.ngay, dt_chot: r.dt_chot, dt_xuat: 0, dt_thanh_cong: 0 });
    for (const r of dailyXuat) {
      const cur = dayMap.get(r.ngay) || { ngay: r.ngay, dt_chot: 0, dt_xuat: 0, dt_thanh_cong: 0 };
      cur.dt_xuat = r.dt_xuat;
      dayMap.set(r.ngay, cur);
    }
    for (const r of dailyTc) {
      const cur = dayMap.get(r.ngay) || { ngay: r.ngay, dt_chot: 0, dt_xuat: 0, dt_thanh_cong: 0 };
      cur.dt_thanh_cong = r.dt_thanh_cong;
      dayMap.set(r.ngay, cur);
    }
    const dailyAll = [...dayMap.values()].sort((a, b) => (a.ngay < b.ngay ? -1 : 1));
    const daily = dailyAll.filter((r) => r.ngay >= from && r.ngay <= to);

    function trendVsPrior(key) {
      const byDay = new Map(dailyAll.map((r) => [r.ngay, Number(r[key]) || 0]));
      // Spark + tổng kỳ hiện tại = từng ngày trong [from, to]
      const spark = [];
      let recent = 0;
      for (let day = from; day <= to; day = shiftYmd(day, 1)) {
        const v = byDay.get(day) || 0;
        spark.push(v);
        recent += v;
      }
      // Kỳ trước: cùng số ngày, kết thúc ngày trước `from`
      let prior = 0;
      for (let day = priorFrom; day <= priorTo; day = shiftYmd(day, 1)) {
        prior += byDay.get(day) || 0;
      }
      let pct = null;
      if (prior > 0) pct = (recent - prior) / prior;
      else if (recent > 0) pct = 1;
      return {
        pct,
        spark,
        recent,
        prior,
        period_days: periodDays,
        prior_from: priorFrom,
        prior_to: priorTo,
      };
    }
    const trend = {
      chot: trendVsPrior('dt_chot'),
      xuat: trendVsPrior('dt_xuat'),
      thanh_cong: trendVsPrior('dt_thanh_cong'),
      label: trendCompareLabel,
      period_days: periodDays,
      prior_from: priorFrom,
      prior_to: priorTo,
    };

    // Nhóm đơn: % so sánh theo KPI cohort kỳ trước (không lấy tổng ngày phát sinh).
    // Điều kiện phải y hệt cohort kỳ này (bỏ tiền hộp), không thì % lệch.
    if (doTheo === 'nhom_don' && !hasSlice) {
      const pPrior = [priorFrom, priorTo];
      const wherePrior = orderExtraWhere(pPrior);
      const priorCohort = (
        await dbQuery(
          `
        SELECT
          coalesce(sum(${tienDon(pPrior)}),0)::float AS dt_chot,
          coalesce(sum(${tienXuat(tienDon(pPrior))}) FILTER (
            WHERE o.ngay_xuat IS NOT NULL AND o.ngay_xuat <= $2::date
          ),0)::float AS dt_xuat,
          coalesce(sum(${tienTc(tienDon(pPrior))}) FILTER (
            WHERE ${NHOM_BO_HUY} AND o.ngay_thanh_cong IS NOT NULL AND o.ngay_thanh_cong <= $2::date
              AND (o.ngay_xuat IS NULL OR o.ngay_thanh_cong >= o.ngay_xuat)
          ),0)::float AS dt_thanh_cong
        FROM ${fq('fact_don_hang_moi_nhat')} o
        ${sqlJoinOrderDtClean('o')}
        WHERE o.ngay BETWEEN $1::date AND $2::date
          ${wherePrior}`,
          pPrior
        )
      ).rows[0];
      const pctDelta = (cur, prev) => {
        const c = Number(cur) || 0;
        const p = Number(prev) || 0;
        if (p > 0) return (c - p) / p;
        if (c > 0) return 1;
        return null;
      };
      let pChot = Number(priorCohort?.dt_chot) || 0;
      // Global: DT chốt kỳ này lấy từ fact_doanh_thu → kỳ trước cũng vậy.
      if (currentSchema() === 'global' && !(q.trang_thai && q.trang_thai !== 'All')) {
        const factPrior = sqlOverviewDtChotFactAgg(q, [priorFrom, priorTo]);
        pChot = (await dbQuery(factPrior.sql, factPrior.params)).rows[0]?.dt || 0;
      }
      const pXuat = Number(priorCohort?.dt_xuat) || 0;
      const pTc = Number(priorCohort?.dt_thanh_cong) || 0;
      trend.chot = { ...trend.chot, pct: pctDelta(dtChot, pChot), recent: dtChot, prior: pChot };
      trend.xuat = { ...trend.xuat, pct: pctDelta(dtXuat, pXuat), recent: dtXuat, prior: pXuat };
      trend.thanh_cong = {
        ...trend.thanh_cong,
        pct: pctDelta(dtTc, pTc),
        recent: dtTc,
        prior: pTc,
      };
    }

    const [chuaStatusRes, chuaAgeRes] = await chuaP;
    const chuaXuatByStatus = chuaStatusRes.rows;
    const chuaXuatByAge = chuaAgeRes.rows;
    const ageOrder = ['0-3', '4-7', '8-14', '15-30', '>30'];
    const ageLabel = {
      '0-3': '0–3 ngày',
      '4-7': '4–7 ngày',
      '8-14': '8–14 ngày',
      '15-30': '15–30 ngày',
      '>30': '>30 ngày',
    };
    const ageMap = new Map(chuaXuatByAge.map((r) => [r.bucket, r]));
    const chuaXuatAge = ageOrder.map((b) => ({
      bucket: b,
      label: ageLabel[b],
      don: ageMap.get(b)?.don || 0,
      dt: ageMap.get(b)?.dt || 0,
    }));
    const chuaXuatTong = tuoiCho
      ? { don: donChot, dt: dtChot }
      : {
          don: chuaXuatByStatus.reduce((s, r) => s + (r.don || 0), 0),
          dt: chuaXuatByStatus.reduce((s, r) => s + (r.dt || 0), 0),
        };

    const [bySpuRes, chotKhoRes, donKhoRes, xuatKhoRes, tcKhoRes, hoanKhoRes] = await spuKhoP;
    const bySpu = bySpuRes.rows;
    const chotByKho = chotKhoRes.rows;
    const xuatByKho = xuatKhoRes.rows;
    const tcByKho = tcKhoRes.rows;
    const hoanByKho = hoanKhoRes.rows;

    const khoMap = new Map();
    // Global, không lọc kho hoặc đang chọn cả hai kho Nhật: hai kho Nhật chung một dòng (đơn chốt ghi ở kho có VAT nhưng xuất từ kho không VAT).
    const gopNhat = currentSchema() === 'global' && (!q.kho || q.kho === 'All' || ['KHO NHẬT BẢN', 'KHO NHẬT BẢN KHÔNG VAT'].every((k) => q.kho.split('|').includes(k)));
    const ensureKho = (khoGoc) => {
      const kho = gopNhat && ['KHO NHẬT BẢN', 'KHO NHẬT BẢN KHÔNG VAT'].includes(khoGoc) ? KHO_NHAT_GOP : khoGoc;
      if (!khoMap.has(kho)) {
        khoMap.set(kho, {
          kho,
          dt_chot: 0,
          don_chot: 0,
          dt_xuat: 0,
          don_xuat: 0,
          dt_thanh_cong: 0,
          don_thanh_cong: 0,
          dt_hoan: 0,
          don_hoan: 0,
        });
      }
      return khoMap.get(kho);
    };
    for (const r of chotByKho) {
      const cur = ensureKho(r.kho);
      cur.dt_chot += Number(r.dt_chot) || 0;
      cur.don_chot += Number(r.don_chot) || 0;
    }
    for (const r of donKhoRes.rows) ensureKho(r.kho).don_chot += Number(r.don_chot) || 0;
    for (const r of xuatByKho) {
      const cur = ensureKho(r.kho);
      cur.dt_xuat += Number(r.dt_xuat) || 0;
      cur.don_xuat += Number(r.don_xuat) || 0;
    }
    for (const r of tcByKho) {
      const cur = ensureKho(r.kho);
      cur.dt_thanh_cong += Number(r.dt_thanh_cong) || 0;
      cur.don_thanh_cong += Number(r.don_thanh_cong) || 0;
    }
    for (const r of hoanByKho) {
      const cur = ensureKho(r.kho);
      cur.dt_hoan += Number(r.dt_hoan) || 0;
      cur.don_hoan += Number(r.don_hoan) || 0;
    }
    const byKho = [...khoMap.values()]
      .map((r) => ({
        ...r,
        ty_le_tc: r.don_chot ? r.don_thanh_cong / r.don_chot : null,
      }))
      .sort((a, b) => b.dt_chot - a.dt_chot);

    const [bridge, split, leadStats, leadRaw] = await leadP;
    let bridge_xuat_tc = null;
    if (bridge) {
      bridge_xuat_tc = {
        xuat_trong_ky: {
          bucket: 'xuat_trong_ky',
          label: 'DT xuất trong kỳ',
          dt: bridge?.dt_xuat_trong_ky || 0,
          don: bridge?.don_xuat_trong_ky || 0,
          sign: 0,
        },
        xuat_truoc_tc_trong_ky: {
          bucket: 'xuat_truoc_tc_trong_ky',
          label: 'Xuất trước kỳ, TC trong kỳ',
          dt: bridge?.dt_xuat_truoc_tc_trong_ky || 0,
          don: bridge?.don_xuat_truoc_tc_trong_ky || 0,
          sign: 1,
        },
        xuat_trong_ky_chua_tc: {
          bucket: 'xuat_trong_ky_chua_tc',
          label: 'Xuất trong kỳ, chưa TC',
          dt: bridge?.dt_xuat_trong_ky_chua_tc || 0,
          don: bridge?.don_xuat_trong_ky_chua_tc || 0,
          sign: -1,
        },
        ...(bridge?.dt_khach_tra ? {
          khach_tra: { bucket: 'khach_tra', label: 'Khách trả hàng trong kỳ', dt: bridge.dt_khach_tra, don: bridge.don_khach_tra || 0, sign: -1 },
        } : {}),
        tc_trong_ky: {
          bucket: 'tc_trong_ky',
          label: 'DT thành công trong kỳ',
          dt: bridge?.dt_tc_trong_ky || 0,
          don: bridge?.don_tc_trong_ky || 0,
          sign: 0,
        },
      };
    }

    let funnel_split = null;
    if (split) {
      const pctOf = (a, b) => (b ? a / b : null);
      const chotDonDt = Number(split?.dt_chot_don) || 0;
      const chotDonDon = Number(split?.don_chot_don) || 0;
      const chuaXuatDt = Number(split?.dt_chua_xuat_ky) || 0;
      const chuaXuatDon = Number(split?.don_chua_xuat_ky) || 0;
      const xuatTuChotDt = Number(split?.dt_xuat_tu_chot_ky) || 0;
      const xuatTuChotDon = Number(split?.don_xuat_tu_chot_ky) || 0;
      const xuatChotTruocDt = Number(split?.dt_xuat_chot_truoc) || 0;
      const xuatChotTruocDon = Number(split?.don_xuat_chot_truoc) || 0;
      const tcTuXuatDt = Number(split?.dt_tc_tu_xuat_ky) || 0;
      const tcTuXuatDon = Number(split?.don_tc_tu_xuat_ky) || 0;
      const tcXuatTruocDt = Number(split?.dt_tc_xuat_truoc) || 0;
      const tcXuatTruocDon = Number(split?.don_tc_xuat_truoc) || 0;
      const chuaTcDt = Number(bridge_xuat_tc?.xuat_trong_ky_chua_tc?.dt) || 0;
      const chuaTcDon = Number(bridge_xuat_tc?.xuat_trong_ky_chua_tc?.don) || 0;
      funnel_split = {
        from,
        to,
        unit: 'don',
        stages: [
          {
            key: 'chot',
            label: 'Chốt',
            color: '#5b4cdb',
            dt: chotDonDt,
            don: chotDonDon,
            within: { dt: chotDonDt, don: chotDonDon, label: 'tạo trong kỳ' },
            carry: { dt: 0, don: 0, label: '' },
            side: {
              tone: 'leak',
              label: 'chưa xuất',
              dt: chuaXuatDt,
              don: chuaXuatDon,
              filterKey: 'pheu_buoc:chot',
            },
            continue_pct: pctOf(xuatTuChotDt, chotDonDt),
          },
          {
            key: 'xuat',
            label: 'Xuất',
            color: '#3b82f6',
            dt: dtXuat,
            don: donXuat,
            within: { dt: xuatTuChotDt, don: xuatTuChotDon, label: 'từ chốt trong kỳ' },
            carry: { dt: xuatChotTruocDt, don: xuatChotTruocDon, label: 'chốt trước kỳ' },
            side: {
              tone: 'leak',
              label: 'chưa TC',
              dt: chuaTcDt,
              don: chuaTcDon,
              filterKey: 'cau_noi:xuat_trong_ky_chua_tc',
            },
            continue_pct: pctOf(tcTuXuatDt, dtXuat),
          },
          {
            key: 'thanh_cong',
            label: 'Thành công',
            color: '#22c55e',
            dt: dtTc,
            don: donTc,
            within: { dt: tcTuXuatDt, don: tcTuXuatDon, label: 'từ xuất trong kỳ' },
            carry: { dt: tcXuatTruocDt, don: tcXuatTruocDon, label: 'xuất trước kỳ' },
            side: {
              tone: 'inflow',
              label: 'xuất trước kỳ',
              dt: tcXuatTruocDt,
              don: tcXuatTruocDon,
              filterKey: 'cau_noi:xuat_truoc_tc_trong_ky',
            },
            continue_pct: null,
          },
        ],
      };
    }
    const leadKeys = ['0', '1', '2', '3', '4', '5', '6-9', '10-14', '15+'];
    const leadMap = new Map(leadRaw.map((r) => [String(r.bucket), r]));
    const lead_time_xuat_tc = {
      buckets: leadKeys.map((key) => ({
        key,
        label: key,
        don: leadMap.get(key)?.don || 0,
        dt: leadMap.get(key)?.dt || 0,
        tail: key === '6-9' || key === '10-14' || key === '15+',
      })),
      median_days: leadStats?.median_days ?? null,
      pct_le_2: leadStats?.pct_le_2 ?? null,
      pct_le_5: leadStats?.pct_le_5 ?? null,
      don_ge_6: leadStats?.don_ge_6 || 0,
      don_total: leadStats?.don_total || 0,
    };

    return {
      from,
      to,
      do_theo: doTheo,
      tuoi_cho: tuoiCho || null,
      lead_bucket: leadBucket || null,
      cau_noi: cauNoi || null,
      pheo_buoc: pheoBuoc || null,
      kpi,
      funnel,
      daily,
      trend,
      chuaXuatByStatus,
      chuaXuatByAge: chuaXuatAge,
      chuaXuatTong,
      bySpu,
      byKho,
      bridge_xuat_tc,
      funnel_split,
      lead_time_xuat_tc,
      note:
        doTheo === 'nhom_don'
          ? 'Theo nhóm đơn: cohort o.ngay ∈ kỳ; xuất/TC = đã xảy ra đến ngày kết thúc kỳ (tỷ lệ ≤100%).'
          : 'Theo ngày phát sinh: TC = ngày thành công ∈ kỳ. KPI DT chốt = Doanh thu Overview (fact_doanh_thu); xuất/TC = đơn theo ngày xuất/TC.',
    };
}

/** Chi tiết đơn + dòng SP của một KH (bấm dòng bảng KH — Phân tích DT). */
async function phanTichDtKhOrders(q) {
  const khKey = String(q.kh_key || '').trim();
  if (!khKey || /^HK/i.test(khKey)) {
    return { kh_key: khKey, ten: null, orders: [] };
  }
  const { from, to } = parseRange(q);
  const p = [from, to, khKey];
  let khoO = '';
  if (q.kho && q.kho !== 'All') khoO = ` AND o.kho = ${pushKho(p, q.kho)}`;
  const dc = fq('dim_customer');

  const r = await dbQuery(
    `
    SELECT o.order_id,
           o.ngay::text AS ngay,
           (${sqlOrderDtThuc('o')})::float AS dt_order,
           ct.line_no,
           ct.spu_key,
           ct.ten_san_pham,
           ct.so_luong,
           ${sqlTenKhExpr("nullif(btrim(o.bill_name), '')")} AS ten_kh,
           nullif(btrim(dc0.full_name), '') AS ten_dim
    FROM ${fq('fact_don_hang_moi_nhat')} o
    ${sqlJoinOrderDtClean('o')}
    ${sqlJoinDimCustomerOnKhKey(sqlKhBucketExpr('o'))}
    LEFT JOIN ${dc} dc0 ON (
      dc0.customer_key::text = $3
      OR btrim(coalesce(dc0.phone, '')) = $3
    )
    LEFT JOIN LATERAL (
      SELECT ct.line_no,
             ct.spu_key,
             coalesce(ct.so_luong, 0)::float AS so_luong,
             coalesce(nullif(btrim(d.ten_san_pham), ''), ct.spu_key, '') AS ten_san_pham
      FROM ${fq('fact_don_hang_ct_moi_nhat')} ct
      LEFT JOIN ${fq('dim_spu')} d ON d.spu_key = ct.spu_key
      WHERE ct.order_id = o.order_id
        AND ct.spu_key IS NOT NULL AND btrim(ct.spu_key) <> ''
        AND ${DV_LINE_OK}
      ORDER BY ct.line_no
    ) ct ON true
    WHERE o.ngay BETWEEN $1::date AND $2::date
      AND ${sqlKhBucketMatch('o', '$3')}
      AND ${sqlOrderChotDtPred('o')}
      AND ${sqlOrderIdNotHop('o.order_id')}
      AND ${sqlOrderHasHangBan('o')}
      ${khoO}
    ORDER BY o.ngay DESC, o.order_id DESC, ct.line_no ASC NULLS LAST, o.order_id`,
    p
  );

  const orders = [];
  const byId = new Map();
  let ten = null;
  let tongSlSp = 0;
  for (const row of r.rows) {
    if (!ten && row.ten_kh) ten = row.ten_kh;
    if (!ten && row.ten_dim) ten = row.ten_dim;
    let ord = byId.get(row.order_id);
    if (!ord) {
      ord = {
        order_id: row.order_id,
        ngay: row.ngay,
        dt: row.dt_order,
        lines: [],
      };
      byId.set(row.order_id, ord);
      orders.push(ord);
    }
    if (!row.spu_key) continue;
    const sl = Number(row.so_luong) || 0;
    tongSlSp += sl;
    ord.lines.push({
      spu_key: row.spu_key,
      ten_san_pham: row.ten_san_pham,
      so_luong: row.so_luong,
    });
  }
  for (const o of orders) {
    o.sl_sp = (o.lines || []).reduce((s, l) => s + (Number(l.so_luong) || 0), 0);
  }
  return {
    kh_key: khKey,
    ten,
    so_don_chot: orders.length,
    tong_sl_sp: tongSlSp,
    orders,
  };
}

async function pheoOrders(q) {
  const { from, to } = parseRange(q);
  const bucket = String(q.bucket || '').trim();
  const allowed = new Set([
    'xuat_trong_ky',
    'xuat_truoc_tc_trong_ky',
    'xuat_trong_ky_chua_tc',
    'tc_trong_ky',
  ]);
  if (!allowed.has(bucket)) return { bucket, rows: [], error: 'bucket không hợp lệ' };

  return withDb(async (c) => {
    const params = [from, to];
    let where = ` AND ${sqlDonKhongChiHop('o')}`;
    if (q.kho && q.kho !== 'All') where += ` AND o.kho = ${pushKho(params, q.kho)}`;
    if (q.trang_thai && q.trang_thai !== 'All') {
      where += ` AND o.trang_thai_ten = ${pushParams(params, q.trang_thai)}`;
    }
    const needDim =
      (q.phan_khuc && q.phan_khuc !== 'All') ||
      (q.phan_nhom && q.phan_nhom !== 'All') ||
      (q.ma_cu_moi && q.ma_cu_moi !== 'All') ||
      (q.spu && q.spu !== 'All');
    if (needDim) {
      const dimConds = [];
      if (q.spu && q.spu !== 'All') dimConds.push(`ct.spu_key = ${pushParams(params, q.spu)}`);
      if (q.phan_khuc && q.phan_khuc !== 'All') {
        dimConds.push(`d.phan_khuc = ${pushMuc(params, q.phan_khuc)}`);
      }
      if (q.phan_nhom && q.phan_nhom !== 'All') {
        dimConds.push(`d.chung_loai = ${pushMuc(params, q.phan_nhom)}`);
      }
      if (q.ma_cu_moi && q.ma_cu_moi !== 'All') {
        dimConds.push(
          `coalesce(nullif(btrim(d.ma_cu_moi),''),'Mã cũ') = ${pushParams(params, q.ma_cu_moi)}`
        );
      }
      where += `
        AND EXISTS (
          SELECT 1 FROM ${fq('fact_don_hang_ct_moi_nhat')} ct
          LEFT JOIN ${fq('dim_spu')} d ON d.spu_key = ct.spu_key
          WHERE ct.order_id = o.order_id AND ${dimConds.join(' AND ')}
        )`;
    }

    let bucketWhere = '';
    if (bucket === 'xuat_trong_ky') {
      bucketWhere = ` AND ${sqlXuatKyPred('o')}`;
    } else if (bucket === 'xuat_truoc_tc_trong_ky') {
      bucketWhere = ` AND ${sqlTcEventPred('o')}
        AND o.ngay_xuat IS NOT NULL AND o.ngay_xuat < $1::date`;
    } else if (bucket === 'xuat_trong_ky_chua_tc') {
      bucketWhere = ` AND ${sqlXuatKyPred('o')}
        AND NOT coalesce(${sqlTcEventPred('o')}, false)`;
    } else if (bucket === 'tc_trong_ky') {
      bucketWhere = ` AND ${sqlTcEventPred('o')}`;
    }

    const rows = (
      await c.query(
        `
      SELECT z.spu_key,
             coalesce(d.ten_san_pham, '') AS ten_san_pham,
             z.order_id,
             z.ngay_xuat,
             z.ngay_thanh_cong,
             z.kho,
             z.trang_thai,
             z.dt
      FROM (
        SELECT ct.spu_key,
               o.order_id,
               o.ngay_xuat::text AS ngay_xuat,
               o.ngay_thanh_cong::text AS ngay_thanh_cong,
               o.kho,
               o.trang_thai_ten AS trang_thai,
               (${/tc_trong_ky/.test(bucket) ? tienTc('o.tong_sau_giam') : tienXuat(sqlTienGoc('o'))} / nullif(count(*) OVER (PARTITION BY o.order_id), 0))::float AS dt
        FROM ${fq('fact_don_hang_moi_nhat')} o
        JOIN ${fq('fact_don_hang_ct_moi_nhat')} ct ON ct.order_id = o.order_id
        LEFT JOIN ${fq('dim_spu')} dl ON dl.spu_key = ct.spu_key
        WHERE 1=1 ${bucketWhere} ${where}
          AND ct.spu_key IS NOT NULL AND btrim(ct.spu_key) <> ''
          ${notDichVuDt('dl')}
          AND NOT ${sqlLaHopQuaPred('ct', 'dl')}
      ) z
      LEFT JOIN ${fq('dim_spu')} d ON d.spu_key = z.spu_key
      ORDER BY z.dt DESC NULLS LAST, z.spu_key, z.order_id DESC
      LIMIT 300`,
        params
      )
    ).rows;

    return { from, to, bucket, rows, so_dong: rows.length };
  });
}

module.exports = {
  ODC_LINE_REV,
  DV_LINE_OK,
  SQL_BAN_THAT_VN,
  sqlGiaTriKho,
  sqlDimPkGlobal,
  sqlDimPkTaiNgayCte,
  sqlSumSlInPkWindow,
  sqlMetricBanOuterWhere,
  DV_LINE_OK,
  mvOrderDtCleanDDL,
  overview,
  sanPham,
  tonKho,
  tonKhoChiTiet,
  revenueTotals,
  badStockAt,
  badStockHistory,
  clearedBadStock,
  hangDangVe,
  hanhDong,
  spuCheck,
  spuByPhanKhuc,
  filterOptions,
  phanTichDoanhThu,
  phanTichDtKhOrders,
  dayTonXau,
  pheoDoanhThu,
  pheoOrders,
};