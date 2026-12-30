/** Phần dùng chung của báo cáo ngày (dailyReport.js) và báo cáo tuần (weeklyReport.js). */
const { dbQuery, runWithSchema } = require('./db');
const { badStockHistory, clearedBadStock } = require('./queries');

const MARKETS = ['global', 'vietnam', 'do_da'];
const MARKET_LABEL = { global: 'Global', vietnam: 'VN', do_da: 'Đồ da' };
const TIME_ZONE = 'Asia/Ho_Chi_Minh';
const REPORT_TABLE = { daily: 'global.daily_reports', weekly: 'global.weekly_reports' };

function addDays(ymd, n) {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/**
 * Ngày gần nhất mỗi thị trường đã có ĐỦ đơn. Nạp lúc 8h50 hôm nay thì mới đủ đến hết hôm qua, nên lấy ngày nạp trừ 1.
 * `finished`: đợt nạp đã chạy hết (bước cuối ghi bảng dash_tep, hoặc 15 phút không có đơn nào được nạp thêm).
 */
async function loadSyncStatus(today) {
  const { rows } = await dbQuery(
    `WITH vn AS (SELECT max(synced_at) AS synced_at FROM vietnam.fact_order)
     SELECT
       (SELECT least(l.den_ngay, (l.lan_tai AT TIME ZONE '${TIME_ZONE}')::date - 1)::text
        FROM global.lich_su_nap l WHERE l.bang = 'fact_don_hang' ORDER BY l.lan_tai DESC LIMIT 1) AS global,
       (SELECT least((SELECT max(o.ngay) FROM vietnam.fact_don_hang_moi_nhat o), (vn.synced_at AT TIME ZONE '${TIME_ZONE}')::date - 1)::text
        FROM vn) AS vietnam,
       (coalesce((SELECT (max(t.cap_nhat) AT TIME ZONE '${TIME_ZONE}')::date FROM global.dash_tep t) >= $1::date, false)
        OR (SELECT vn.synced_at < now() - INTERVAL '15 minutes' FROM vn)) AS finished`,
    [today]
  );
  const r = rows[0] || {};
  // Đồ da lấy từ dữ liệu Việt Nam vừa nạp.
  return { finished: !!r.finished, completeUntil: { global: r.global, vietnam: r.vietnam, do_da: r.vietnam } };
}

/** Đã nạp xong số của hôm qua cho cả ba thị trường. */
async function isDataReady(today) {
  const { finished, completeUntil } = await loadSyncStatus(today);
  const yesterday = addDays(today, -1);
  return finished && MARKETS.every((m) => completeUntil[m] && completeUntil[m] >= yesterday);
}

/**
 * Chạy `buildMarket(market, day)` cho từng thị trường, trả { thị trường: kết quả }.
 * `day` là hôm qua; thị trường chưa nạp xong hôm qua thì lấy ngày gần nhất đã đủ số.
 * `skipFailed`: thị trường nào lỗi thì kết quả là null và vẫn tính các thị trường còn lại.
 */
async function buildMarkets(today, buildMarket, { skipFailed = false } = {}) {
  const yesterday = addDays(today, -1);
  const { completeUntil } = await loadSyncStatus(today);
  const results = {};
  for (const market of MARKETS) {
    try {
      const until = completeUntil[market];
      if (!until) throw new Error(`${market}: không xác định được ngày đã nạp đơn`);
      results[market] = await runWithSchema(market, () => buildMarket(market, until < yesterday ? until : yesterday));
    } catch (e) {
      if (!skipFailed) throw e;
      console.error('[report]', market, e.message);
      results[market] = null;
    }
  }
  return results;
}

const itemKey = (r) => `${r.warehouse}|${r.spu_key}`;
/** Tồn âm là lỗi số tồn, không phải có hàng: không tính là mã tồn xấu mới, và khi có hàng thật thì mới báo. */
const hasStock = (r) => r.qty > 0;
const stockedKeys = (items) => items.filter(hasStock).map(itemKey);

const stockSummary = (stock) => ({
  stock_date: stock.stockDate,
  stock_value: stock.totalValue,
  bad_stock_value: stock.badValue,
  bad_stock_count: new Set(stock.items.map((r) => r.spu_key)).size,
});

/** Vì sao mã vào tồn xấu: 'restocked' hết hàng rồi có lại, 'first_stock' lần đầu có hàng, 'no_sale' đủ số ngày không bán được. */
function reasonFor(item, history = { lastSold: null, previousQty: 0, stockedBefore: false }) {
  let type = 'no_sale';
  if (!history.stockedBefore) type = 'first_stock';
  else if (history.previousQty <= 0) type = 'restocked';
  return { type, days: item.window_days, last_sold: history.lastSold };
}

/** Mã đang tồn xấu mà lần so trước (`previous`: { stockDate, keys }) chưa có. Không có gì để so thì trả rỗng. */
async function newBadItems(market, stock, previous) {
  if (!previous) return [];
  const known = new Set(previous.keys);
  const items = stock.items.filter((r) => hasStock(r) && !known.has(itemKey(r)));
  if (!items.length) return [];
  const history = await badStockHistory(items.map((r) => r.spu_key), stock.stockDate, previous.stockDate);
  const isGlobal = market === 'global';
  return items.map((r) => ({
    code: r.spunew || r.spu_key,
    name: r.ten_san_pham,
    warehouse: isGlobal ? r.warehouse : null,
    qty: r.qty,
    value: r.value,
    reason: reasonFor(r, history.get(`${isGlobal ? r.warehouse : ''}|${r.spu_key}`)),
  }));
}

/** Mã tồn xấu của lần so trước đã bán được đến ngày tồn của báo cáo này. Global ghi kèm kho. */
async function clearedItems(market, stock, previous) {
  if (!previous) return [];
  const items = await clearedBadStock(previous.stockDate, stock.stockDate);
  return items.map((r) => ({ ...r, warehouse: market === 'global' ? r.warehouse : null }));
}

async function hasReport(kind, reportDate) {
  const { rows } = await dbQuery(`SELECT 1 AS found FROM ${REPORT_TABLE[kind]} WHERE report_date = $1::date`, [reportDate]);
  return rows.length > 0;
}

const pickMarkets = (content, markets) =>
  Object.fromEntries(MARKETS.filter((m) => markets.includes(m) && content[m]).map((m) => [m, content[m]]));

/** Báo cáo ngày và tuần của khoảng một tháng gần nhất cho chuông thông báo, chỉ gồm các thị trường được xem. */
async function listReports(markets) {
  const { rows } = await dbQuery(
    `SELECT 'daily' AS kind, report_date::text AS report_date, sent_at, content FROM ${REPORT_TABLE.daily}
     UNION ALL
     SELECT 'weekly', report_date::text, sent_at, content FROM ${REPORT_TABLE.weekly}
     ORDER BY sent_at DESC LIMIT 35`,
    []
  );
  return rows.map((r) => ({ ...r, content: pickMarkets(r.content, markets) }));
}

const formatNumber = (n, digits) => Number(n).toLocaleString('vi-VN', { minimumFractionDigits: digits, maximumFractionDigits: digits });
/** Cùng cách viết tiền với fmt.money ở fe/src/lib/format.js. */
function formatMoney(v) {
  const abs = Math.abs(v);
  if (abs >= 1e9) return `${formatNumber(v / 1e9, 3)} tỷ`;
  if (abs >= 1e6) return `${formatNumber(v / 1e6, 1)}M`;
  if (abs >= 1e3) return `${formatNumber(v / 1e3, 0)}K`;
  return formatNumber(v, 0);
}
const formatDay = (ymd) => `${ymd.slice(8, 10)}/${ymd.slice(5, 7)}`;
const formatBadRatio = (r) => `${formatNumber(r.stock_value > 0 ? (r.bad_stock_value / r.stock_value) * 100 : 0, 1)}%`;

/**
 * Nội dung thông báo đẩy, mỗi thị trường một dòng: `title(ngày số liệu)`, `line(số của thị trường)`.
 * Thị trường nạp trễ hơn các thị trường khác thì ghi rõ số đến ngày nào.
 */
function composePush(report, markets, { title, line }) {
  const yesterday = addDays(report.report_date, -1);
  const entries = Object.entries(pickMarkets(report.content, markets));
  const mainDate = entries.map(([, r]) => r.date).filter(Boolean).sort().pop() || yesterday;
  const missingNote = mainDate < yesterday ? ` (chưa nạp số ngày ${formatDay(yesterday)})` : '';
  const body = entries.map(([market, r]) => {
    const label = MARKET_LABEL[market];
    if (r.error) return `${label}: chưa lấy được số`;
    return `${label}${r.date < mainDate ? ` (số ngày ${formatDay(r.date)})` : ''}: ${line(r)}`;
  });
  return { title: `${title(mainDate)}${missingNote}`, body: body.join('\n') };
}

const countCodes = (items) => new Set(items.map((i) => i.code)).size;

module.exports = {
  MARKETS,
  addDays,
  isDataReady,
  buildMarkets,
  stockedKeys,
  stockSummary,
  newBadItems,
  clearedItems,
  hasReport,
  listReports,
  formatNumber,
  formatMoney,
  formatDay,
  formatBadRatio,
  composePush,
  countCodes,
};
