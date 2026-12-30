/** Đọc báo cáo ngày và báo cáo tuần (be/lib/dailyReport.js, weeklyReport.js): cộng các thị trường được xem và cách viết số riêng của báo cáo. */

/** Thứ tự hiện trong báo cáo. */
export const MARKETS = [
  { id: 'vietnam', label: 'Việt Nam' },
  { id: 'global', label: 'Global' },
  { id: 'do_da', label: 'Đồ da' },
];

/** Mỗi loại báo cáo: khoảng doanh thu chính, khoảng để so, và tồn xấu của lần trước nằm ở field nào. */
const FIELDS = {
  daily: { main: 'month', other: 'day', before: 'day_before' },
  weekly: { main: 'week', other: 'previous_week', before: 'week_before' },
};

const decimal = (n, digits) => Number(n).toLocaleString('vi-VN', { minimumFractionDigits: digits, maximumFractionDigits: digits });
export const millions = (v) => decimal((v || 0) / 1e6, 1);
/** Từ 1 tỷ trở lên viết theo tỷ, dưới thì theo triệu: { number: '19,24', unit: 'tỷ' }. */
export const moneyParts = (v) => (Math.abs(v) >= 1e9 ? { number: decimal(v / 1e9, 2), unit: 'tỷ' } : { number: millions(v), unit: 'triệu' });
export const money = (v) => Object.values(moneyParts(v)).join(' ');

export const formatDay = (ymd) => `${ymd.slice(8, 10)}/${ymd.slice(5, 7)}`;
/** Kèm năm khi khác năm của `day`: «11/10/2025». */
export const formatDayFrom = (ymd, day) => (ymd.slice(0, 4) === day.slice(0, 4) ? formatDay(ymd) : `${formatDay(ymd)}/${ymd.slice(0, 4)}`);
export const addDays = (ymd, n) => new Date(Date.parse(`${ymd}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
export const dayBefore = (ymd) => addDays(ymd, -1);
/** 7 ngày đến hết `lastDay`: «19/12 – 25/12», không ngắt dòng ở giữa. */
export const formatWeek = (lastDay) => `${formatDay(addDays(lastDay, -6))}\u00a0–\u00a0${formatDay(lastDay)}`;
/** «+10,3%» so với `before`; `before` bằng 0 thì null. */
export const formatChange = (now, before) => (before > 0 ? `${now >= before ? '+' : '-'}${decimal(Math.abs(now / before - 1) * 100, 1)}%` : null);
export const todayInVietnam = () => new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' }).slice(0, 10);

/** Trùng với tham số trong đường dẫn của thông báo đẩy (be/src/notifications/report.service.ts). */
export const reportId = (report) => `${report.kind}-${report.report_date}`;

/** Ngày số liệu mới nhất trong báo cáo; hôm nạp trễ thì cũ hơn hôm trước ngày báo. */
export const reportDay = (report) =>
  Object.values(report.content).map((m) => m.date).filter(Boolean).sort().pop() || dayBefore(report.report_date);

export const reportTitle = (report) =>
  report.kind === 'weekly' ? `Báo cáo tuần ${formatWeek(reportDay(report))}` : `Báo cáo ngày ${formatDay(reportDay(report))}`;

/** Khoảng ngày của doanh thu chính: từ đầu tháng (báo cáo ngày) hoặc 7 ngày (báo cáo tuần). */
export function reportRange(report) {
  const to = reportDay(report);
  return { from: report.kind === 'weekly' ? addDays(to, -6) : `${to.slice(0, 8)}01`, to };
}

const ratio = (part, total) => (total > 0 ? part / total : 0);

/** Số tổng của báo cáo. Thị trường lỗi (chưa lấy được số) không cộng vào tổng. */
export function summarizeReport(report) {
  const fields = FIELDS[report.kind];
  const markets = MARKETS.filter((m) => report.content[m.id]).map((m) => {
    const data = report.content[m.id];
    if (data.error) return { ...m, error: true };
    // Báo cáo lưu trước đây còn lẫn mã tồn âm (lỗi số tồn) trong danh sách mã mới.
    const newItems = data.new_items.filter((item) => item.qty > 0);
    return { ...m, ...data, new_items: newItems, revenue: { main: data.revenue[fields.main], other: data.revenue[fields.other] }, before: data[fields.before] };
  });
  const loaded = markets.filter((m) => !m.error);
  const sum = (pick) => loaded.reduce((total, m) => total + (pick(m) || 0), 0);
  /** `period`: 'main' là số to, 'other' là số bé (hôm qua hoặc tuần trước). */
  const revenue = (metric, period) => ({
    amount: sum((m) => m.revenue[period][metric].amount),
    orders: sum((m) => m.revenue[period][metric].orders),
  });
  const itemsOf = (field) => loaded.flatMap((m) => m[field].map((item) => ({ ...item, market: m.id, marketLabel: m.label })));
  /** Một mã nằm ở hai kho Global vẫn đếm là một mã. */
  const codeCount = (field) => sum((m) => new Set(m[field].map((i) => i.code)).size);
  const compared = loaded.length > 0 && loaded.every((m) => m.before);
  const badValue = sum((m) => m.bad_stock_value);
  const stockValue = sum((m) => m.stock_value);
  return {
    markets: markets.map((m) => (m.error ? m : { ...m, bad_ratio: ratio(m.bad_stock_value, m.stock_value) })),
    loaded,
    revenue,
    badValue,
    stockValue,
    badRatio: ratio(badValue, stockValue),
    badRatioBefore: compared ? ratio(sum((m) => m.before.bad_stock_value), sum((m) => m.before.stock_value)) : null,
    newItems: itemsOf('new_items').sort((a, b) => b.value - a.value),
    newCodeCount: codeCount('new_items'),
    clearedItems: itemsOf('cleared_items').sort((a, b) => b.revenue - a.revenue),
    clearedCodeCount: codeCount('cleared_items'),
  };
}
