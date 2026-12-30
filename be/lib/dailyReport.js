/**
 * Báo cáo ngày cho thông báo 9h sáng: doanh thu chốt / xuất / thành công từ đầu tháng và của ngày hôm trước,
 * % giá trị tồn xấu, những mã mới vào nhóm tồn xấu, những mã tồn xấu được đẩy đi.
 *
 * Mã mới = mã đang tồn xấu mà lần báo trước chưa có (chưa có lần báo nào thì so với ngày tồn liền trước).
 * Mã đẩy đi = mã tồn xấu của lần báo trước nay bán được, tính như trang Hiệu quả đẩy tồn xấu.
 * Global xét theo SPU × nhóm kho như trang Tồn kho cuối kỳ; Việt Nam, Đồ da gộp mọi kho.
 */
const { dbQuery, dbWrite } = require('./db');
const { revenueTotals, badStockAt } = require('./queries');
const common = require('./reportCommon');

const { addDays, stockedKeys } = common;
const kind = 'daily';
/** Số mã liệt kê trong thông báo đẩy; đủ danh sách thì xem ở chuông. */
const MAX_CODES_IN_PUSH = 5;

const isDue = () => true;

/** Danh sách mã tồn xấu của lần báo gần nhất có ngày tồn trước `stockDate`. */
async function previousReport(market, stockDate) {
  const { rows } = await dbQuery(
    `SELECT r.content->$1::text->>'stock_date' AS "stockDate", r.bad_stock_keys->$1::text AS keys
     FROM global.daily_reports r
     WHERE r.content->$1::text->>'stock_date' < $2::text AND r.bad_stock_keys ? $1::text
     ORDER BY r.report_date DESC LIMIT 1`,
    [market, stockDate]
  );
  return rows[0] || null;
}

async function buildMarket(market, day) {
  const [ofDay, ofMonth, stock] = await Promise.all([
    revenueTotals(day, day),
    revenueTotals(`${day.slice(0, 8)}01`, day),
    badStockAt(day),
  ]);
  if (!stock) throw new Error(`${market}: chưa có tồn kho đến ngày ${day}`);
  const [reported, dayBefore] = await Promise.all([previousReport(market, stock.stockDate), badStockAt(addDays(stock.stockDate, -1))]);
  const previous = reported || (dayBefore && { stockDate: dayBefore.stockDate, keys: stockedKeys(dayBefore.items) });
  const [newItems, clearedItems] = await Promise.all([common.newBadItems(market, stock, previous), common.clearedItems(market, stock, previous)]);
  return {
    keys: stockedKeys(stock.items),
    content: {
      date: day,
      revenue: { month: ofMonth, day: ofDay },
      ...common.stockSummary(stock),
      day_before: dayBefore && { stock_value: dayBefore.totalValue, bad_stock_value: dayBefore.badValue },
      compared_to: previous ? previous.stockDate : null,
      new_items: newItems,
      cleared_items: clearedItems,
    },
  };
}

/** Báo cáo gửi sáng `today` (YYYY-MM-DD giờ VN). Thị trường lỗi khi `skipFailed` thì ghi { error: true }. */
async function buildReport(today, options) {
  const report = { kind, report_date: today, content: {}, bad_stock_keys: {} };
  for (const [market, result] of Object.entries(await common.buildMarkets(today, buildMarket, options))) {
    report.content[market] = result ? result.content : { error: true };
    if (result) report.bad_stock_keys[market] = result.keys;
  }
  return report;
}

/** Lưu báo cáo. Trả false nếu máy chủ khác đã lưu báo cáo của ngày này (máy đó gửi). */
async function saveReport(report) {
  const { rows } = await dbWrite(
    `INSERT INTO global.daily_reports (report_date, content, bad_stock_keys) VALUES ($1::date, $2::jsonb, $3::jsonb)
     ON CONFLICT (report_date) DO NOTHING RETURNING 1 AS saved`,
    [report.report_date, JSON.stringify(report.content), JSON.stringify(report.bad_stock_keys)]
  );
  return rows.length > 0;
}

function pushLine(r) {
  const codes = [...new Set(r.new_items.map((i) => i.code))];
  const more = codes.length > MAX_CODES_IN_PUSH ? ` và ${codes.length - MAX_CODES_IN_PUSH} mã khác` : '';
  const newCodes = codes.length ? `${codes.length} mã mới: ${codes.slice(0, MAX_CODES_IN_PUSH).join(', ')}${more}` : 'không có mã mới';
  return `DT chốt ${common.formatMoney(r.revenue.day.closed.amount)} · tồn xấu ${common.formatBadRatio(r)} · đẩy đi ${common.countCodes(r.cleared_items)} mã · ${newCodes}`;
}

const pushText = (report, markets) =>
  common.composePush(report, markets, { title: (day) => `Báo cáo ngày ${common.formatDay(day)}`, line: pushLine });

module.exports = { kind, isDue, buildReport, saveReport, pushText };
