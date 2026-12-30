import { useEffect, useRef, useState } from 'react';
import { fmt } from '../lib/format';
import {
  addDays,
  dayBefore,
  formatChange,
  formatDay,
  formatDayFrom,
  formatWeek,
  millions,
  money,
  moneyParts,
  reportDay,
  reportRange,
  reportTitle,
  summarizeReport,
  todayInVietnam,
} from '../lib/report';
import logoVcb from '../assets/logo-vcb.png';

const METRICS = [
  { id: 'closed', label: 'Chốt' },
  { id: 'shipped', label: 'Xuất' },
  { id: 'delivered', label: 'Thành công' },
];
const TEXT = {
  daily: { revenue: 'Doanh thu từ đầu tháng', before: 'Hôm trước' },
  weekly: { revenue: 'Doanh thu trong tuần', before: 'Tuần trước' },
};
const WAREHOUSE_LABEL = { 'KHO THÁI LAN': 'Kho Thái', 'KHO NHẬT BẢN (CẢ 2 KHO)': 'Kho Nhật' };
const MAX_ITEMS_SHOWN = 5;
const RING_RADIUS = 48;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;

const longDate = (ymd) => {
  const weekday = new Date(`${ymd}T12:00:00Z`).toLocaleDateString('vi-VN', { weekday: 'long', timeZone: 'UTC' });
  return `${weekday.replace(/(^|\s)\S/g, (c) => c.toUpperCase())}, ${ymd.slice(8, 10)}/${ymd.slice(5, 7)}/${ymd.slice(0, 4)}`;
};
/** Bỏ nhãn trong ngoặc ở đầu và mã đơn ở cuối cho dễ đọc; tên đầy đủ xem khi rê chuột. */
const shortName = (name) => String(name || '').replace(/^\s*\([^)]*\)\s*/, '').replace(/\s*-\s*HK\d+\s*$/i, '');

function reasonText({ type, days, last_sold: lastSold }, day) {
  const sold = lastSold ? `bán lần cuối ${formatDayFrom(lastSold, day)}` : 'chưa bán được';
  if (type === 'restocked') return `Hàng có lại, ${sold}`;
  if (type === 'first_stock') return `Mới có hàng, ${sold}`;
  return `${days} ngày chưa bán được`;
}

/** Số bé trong thẻ doanh thu: ngày hôm trước kèm số đơn, hoặc tuần trước kèm % tăng giảm. */
function OtherPeriod({ weekly, label, now, other }) {
  const change = weekly ? formatChange(now.amount, other.amount) : null;
  return (
    <p className="report-card-day">
      {label} <b>{millions(other.amount)} triệu</b>
      {weekly ? null : <span>{fmt.num(other.orders)} đơn</span>}
      {change ? <span className={change.startsWith('+') ? 'report-up' : 'report-down'}>{change}</span> : null}
    </p>
  );
}

function RevenueSection({ summary, day, weekly, text }) {
  const dayLabel = (date) => (date === dayBefore(todayInVietnam()) ? 'Hôm qua' : `Ngày ${formatDay(date)}`);
  /** Báo cáo tuần: thị trường nạp trễ thì 7 ngày của nó kết thúc sớm hơn, ghi rõ đến ngày nào. */
  const rowLabel = (date) => {
    if (!weekly) return dayLabel(date);
    return date === day ? 'Tuần trước' : `Đến ${formatDay(date)}`;
  };
  return (
    <section className="report-section">
      <h3>{text.revenue}</h3>
      <div className="report-cards">
        {METRICS.map((metric) => {
          const main = summary.revenue(metric.id, 'main');
          const { number, unit } = moneyParts(main.amount);
          return (
            <div className="report-card" key={metric.id}>
              <div>
                <span className="report-card-label">{metric.label}</span>
                <p className="report-card-value">
                  {number} <small>{unit}</small>
                </p>
                <span className="report-muted">{fmt.num(main.orders)} đơn</span>
              </div>
              <OtherPeriod weekly={weekly} label={rowLabel(day)} now={main} other={summary.revenue(metric.id, 'other')} />
            </div>
          );
        })}
      </div>
      <table className="report-table">
        <thead>
          <tr>
            <th scope="col">Triệu đồng</th>
            {METRICS.map((metric) => (
              <th scope="col" key={metric.id}>{metric.label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {summary.markets.map((m) =>
            m.error ? (
              <tr key={m.id}>
                <th scope="row">{m.label}</th>
                <td colSpan={METRICS.length} className="report-muted">Chưa lấy được số, tổng chưa gồm phần này</td>
              </tr>
            ) : (
              <tr key={m.id}>
                <th scope="row">
                  {m.label}
                  <small>{rowLabel(m.date)}</small>
                </th>
                {METRICS.map((metric) => (
                  <td key={metric.id}>
                    {millions(m.revenue.main[metric.id].amount)}
                    <small>{millions(m.revenue.other[metric.id].amount)}</small>
                  </td>
                ))}
              </tr>
            )
          )}
        </tbody>
      </table>
    </section>
  );
}

function BadStockSection({ summary, text }) {
  return (
    <section className="report-section report-stock">
      <h3>Tồn xấu chiếm bao nhiêu trong kho</h3>
      <div className="report-ring">
        <svg viewBox="0 0 108 108" width="108" height="108" aria-hidden>
          <circle cx="54" cy="54" r={RING_RADIUS} />
          <circle
            className="report-ring-bad"
            cx="54"
            cy="54"
            r={RING_RADIUS}
            strokeDasharray={`${summary.badRatio * RING_LENGTH} ${RING_LENGTH}`}
            transform="rotate(-90 54 54)"
          />
          <text x="54" y="54" dy="0.35em" textAnchor="middle">{fmt.pct(summary.badRatio)}</text>
        </svg>
        <div>
          <p className="report-ring-value">{money(summary.badValue)}</p>
          <p className="report-muted">trên tồn kho {money(summary.stockValue)}</p>
          {summary.badRatioBefore != null ? <p className="report-muted">{text.before} {fmt.pct(summary.badRatioBefore)}</p> : null}
        </div>
      </div>
      <ul className="report-bars">
        {summary.markets.filter((m) => !m.error).map((m) => (
          <li key={m.id}>
            <span>{m.label}</span>
            <span className="report-bar" aria-hidden>
              <i style={{ width: `${m.bad_ratio * 100}%` }} />
            </span>
            <b>{fmt.pct(m.bad_ratio)}</b>
            <span className="report-muted">{fmt.num(m.bad_stock_count)} mã</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Danh sách mã, hiện trước vài dòng. `detail(mã)`: dòng chữ nhỏ dưới tên; `amounts(mã)`: [số chính, số phụ] bên phải. */
function ItemsSection({ title, count, tone, intro, items, showMarket, detail, amounts, empty, note }) {
  const [showAll, setShowAll] = useState(false);
  const shown = showAll ? items : items.slice(0, MAX_ITEMS_SHOWN);
  return (
    <section className="report-section">
      <h3>
        {title} <span className={`report-badge${tone ? ` is-${tone}` : ''}`}>{fmt.num(count)} mã</span>
      </h3>
      {items.length ? (
        <>
          {intro ? <p className="report-muted report-intro">{intro}</p> : null}
          <ul className="report-items">
            {shown.map((item) => {
              const [main, sub] = amounts(item);
              const place = item.warehouse ? WAREHOUSE_LABEL[item.warehouse] || item.warehouse : null;
              return (
                <li key={`${item.market}|${item.warehouse}|${item.code}`}>
                  <div>
                    <b>{item.code}</b>
                    <span className="report-item-name" title={item.name}>{shortName(item.name)}</span>
                    <span className="report-muted">{[showMarket ? item.marketLabel : null, place, detail(item)].filter(Boolean).join(' · ')}</span>
                  </div>
                  <div className="report-item-value">
                    <b>{main}</b>
                    <span className="report-muted">{sub}</span>
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      ) : (
        <p className="report-muted">{empty}</p>
      )}
      {items.length > shown.length ? (
        <button type="button" className="report-more" onClick={() => setShowAll(true)}>
          Xem thêm {fmt.num(items.length - shown.length)} dòng
        </button>
      ) : null}
      {note ? <p className="report-muted">{note}</p> : null}
    </section>
  );
}

/** «Cả 3 mã đều của Việt Nam. Global và Đồ da không có mã mới.» */
function newItemsNote({ loaded, newCodeCount }) {
  const withNew = loaded.filter((m) => m.new_items.length);
  const without = loaded.filter((m) => !m.new_items.length).map((m) => m.label);
  const parts = [];
  if (withNew.length === 1 && loaded.length > 1) {
    parts.push(newCodeCount > 1 ? `Cả ${newCodeCount} mã đều của ${withNew[0].label}.` : `Mã này của ${withNew[0].label}.`);
  }
  if (withNew.length && without.length) {
    parts.push(`${without.join(', ').replace(/, ([^,]*)$/, ' và $1')} không có mã mới.`);
  }
  return parts.join(' ');
}

function NewItemsSection({ summary, day }) {
  return (
    <ItemsSection
      title="Tồn xấu có thêm"
      count={summary.newCodeCount}
      items={summary.newItems}
      showMarket={summary.loaded.filter((m) => m.new_items.length).length > 1}
      detail={(item) => reasonText(item.reason, day)}
      amounts={(item) => [money(item.value), `${fmt.num(item.qty)} cái`]}
      empty="Không có mã nào mới vào tồn xấu."
      note={newItemsNote(summary)}
    />
  );
}

/** Mã đang tồn xấu mà bán được, tính như trang Hiệu quả đẩy tồn xấu. */
function ClearedItemsSection({ summary }) {
  const { clearedItems } = summary;
  const total = (field) => clearedItems.reduce((sum, item) => sum + item[field], 0);
  return (
    <ItemsSection
      title="Tồn xấu được đẩy đi"
      count={summary.clearedCodeCount}
      tone="ok"
      intro={`Bán được ${fmt.num(total('qty'))} cái, doanh thu ${money(total('revenue'))}`}
      items={clearedItems}
      showMarket={summary.loaded.length > 1}
      detail={(item) => (item.remaining > 0 ? `Còn ${fmt.num(item.remaining)} cái` : 'Đã hết hàng')}
      // Bán rồi trả ngay thì số cái bằng 0, trang Hiệu quả đẩy tồn xấu vẫn tính là đã đẩy vì có đơn.
      amounts={(item) => [money(item.revenue), item.qty > 0 ? `Bán ${fmt.num(item.qty)} cái` : `${fmt.num(item.orders)} đơn`]}
      empty="Chưa đẩy được mã tồn xấu nào."
    />
  );
}

/** Báo cáo ngày hoặc báo cáo tuần. `onLater`: đóng nhưng vẫn để là chưa xem; `onClose`: đã xem; `onOpenDash({ from, to })`: mở Tổng quan. */
export default function ReportDialog({ report, onLater, onClose, onOpenDash }) {
  const ref = useRef(null);
  useEffect(() => {
    if (ref.current.open) return;
    ref.current.showModal();
    // Mặc định trình duyệt đưa con trỏ vào nút đóng và vẽ viền quanh nút.
    ref.current.focus();
  }, []);
  const day = reportDay(report);
  const expected = dayBefore(report.report_date);
  const summary = summarizeReport(report);
  const weekly = report.kind === 'weekly';
  const text = TEXT[report.kind];
  return (
    <dialog
      ref={ref}
      className="report-dialog"
      tabIndex={-1}
      aria-labelledby="reportTitle"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => e.target === ref.current && onClose()}
    >
      <div className="report">
        <header className="report-head">
          <img src={logoVcb} alt="" />
          <div>
            <h2 id="reportTitle">{reportTitle(report)}</h2>
            <p>
              {weekly ? `So với tuần trước ${formatWeek(addDays(day, -7))}` : longDate(day)}
              {day < expected ? `, chưa có số ngày ${formatDay(expected)}` : ''}
            </p>
          </div>
          <button type="button" className="report-close" aria-label="Đóng" onClick={onClose}>
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" aria-hidden>
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </header>
        <div className="report-body">
          {summary.loaded.length ? (
            <>
              <RevenueSection summary={summary} day={day} weekly={weekly} text={text} />
              <BadStockSection summary={summary} text={text} />
              <div className="report-split">
                <NewItemsSection summary={summary} day={day} />
                <ClearedItemsSection summary={summary} />
              </div>
            </>
          ) : (
            <p className="report-empty report-muted">Chưa lấy được số của báo cáo này.</p>
          )}
        </div>
        <footer className="report-foot">
          <button type="button" onClick={onLater}>Để sau</button>
          <button type="button" className="is-primary" onClick={() => onOpenDash(reportRange(report))}>Xem chi tiết trên dash</button>
        </footer>
      </div>
    </dialog>
  );
}
