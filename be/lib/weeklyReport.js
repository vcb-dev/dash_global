/**
 * Báo cáo tuần cho thông báo 9h sáng thứ 7: doanh thu chốt / xuất / thành công của 7 ngày đến hết thứ 6 so với 7 ngày liền trước,
 * % giá trị tồn xấu so với một tuần trước, những mã vào nhóm tồn xấu và những mã tồn xấu được đẩy đi trong tuần.
 *
 * Mã mới = mã đang tồn xấu mà một tuần trước chưa có. Mã đẩy đi = mã tồn xấu của một tuần trước mà trong tuần bán được.
 * Phạm vi mã và kho như báo cáo ngày.
 */
const { dbWrite } = require('./db');
const { revenueTotals, badStockAt } = require('./queries');
const common = require('./reportCommon');

const { addDays, stockedKeys } = common;
const kind = 'weekly';
const SATURDAY = 6;
const DAYS = 7;

const isDue = (today) => new Date(`${today}T12:00:00Z`).getUTCDay() === SATURDAY;
const firstDay = (lastDay) => addDays(lastDay, 1 - DAYS);

async function buildMarket(market, day) {
  const lastDayBefore = addDays(day, -DAYS);
  const [week, previousWeek, stock] = await Promise.all([
    revenueTotals(firstDay(day), day),
    revenueTotals(firstDay(lastDayBefore), lastDayBefore),
    badStockAt(day),
  ]);
  if (!stock) throw new Error(`${market}: chưa có tồn kho đến ngày ${day}`);
  const weekBefore = await badStockAt(addDays(stock.stockDate, -DAYS));
  const previous = weekBefore && { stockDate: weekBefore.stockDate, keys: stockedKeys(weekBefore.items) };
  const [newItems, clearedItems] = await Promise.all([common.newBadItems(market, stock, previous), common.clearedItems(market, stock, previous)]);
  return {
    date: day,
    revenue: { week, previous_week: previousWeek },
    ...common.stockSummary(stock),
    week_before: weekBefore && { stock_value: weekBefore.totalValue, bad_stock_value: weekBefore.badValue },
    compared_to: previous ? previous.stockDate : null,
    new_items: newItems,
    cleared_items: clearedItems,
  };
}

/** Báo cáo gửi sáng thứ 7 `today` (YYYY-MM-DD giờ VN). Thị trường lỗi khi `skipFailed` thì ghi { error: true }. */
async function buildReport(today, options) {
  const markets = Object.entries(await common.buildMarkets(today, buildMarket, options));
  return { kind, report_date: today, content: Object.fromEntries(markets.map(([market, r]) => [market, r || { error: true }])) };
}

/** Lưu báo cáo. Trả false nếu máy chủ khác đã lưu báo cáo của tuần này (máy đó gửi). */
async function saveReport(report) {
  const { rows } = await dbWrite(
    `INSERT INTO global.weekly_reports (report_date, content) VALUES ($1::date, $2::jsonb)
     ON CONFLICT (report_date) DO NOTHING RETURNING 1 AS saved`,
    [report.report_date, JSON.stringify(report.content)]
  );
  return rows.length > 0;
}

/** « (tăng 10,3%)» so với tuần trước; tuần trước không có doanh thu thì bỏ. */
function changeNote(now, before) {
  if (!(before > 0)) return '';
  const percent = common.formatNumber(Math.abs(now / before - 1) * 100, 1);
  return ` (${now >= before ? 'tăng' : 'giảm'} ${percent}%)`;
}

function pushLine(r) {
  const { week, previous_week: previousWeek } = r.revenue;
  const codes = common.countCodes(r.new_items);
  return `DT chốt ${common.formatMoney(week.closed.amount)}${changeNote(week.closed.amount, previousWeek.closed.amount)} · tồn xấu ${common.formatBadRatio(r)} · đẩy đi ${common.countCodes(r.cleared_items)} mã · ${codes ? `${codes} mã mới` : 'không có mã mới'}`;
}

const pushText = (report, markets) =>
  common.composePush(report, markets, {
    title: (day) => `Báo cáo tuần ${common.formatDay(firstDay(day))} – ${common.formatDay(day)}`,
    line: pushLine,
  });

module.exports = { kind, isDue, buildReport, saveReport, pushText };
