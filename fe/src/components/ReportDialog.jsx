import { useEffect, useRef } from 'react';
import { fmt } from '../lib/format';
import {
  addDays,
  dayBefore,
  formatChange,
  formatDay,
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
const RING_RADIUS = 48;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;

const longDate = (ymd) => {
  const weekday = new Date(`${ymd}T12:00:00Z`).toLocaleDateString('vi-VN', { weekday: 'long', timeZone: 'UTC' });
  return `${weekday.replace(/(^|\s)\S/g, (c) => c.toUpperCase())}, ${ymd.slice(8, 10)}/${ymd.slice(5, 7)}/${ymd.slice(0, 4)}`;
};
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
