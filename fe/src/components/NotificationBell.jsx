import { useCallback, useEffect, useRef, useState } from 'react';
import { getJson, postJson } from '../lib/api';
import { fmt } from '../lib/format';
import { getPushStatus, turnOffPush, turnOnPush } from '../lib/push';
import { formatChange, formatDay, money, reportId, reportTitle, summarizeReport } from '../lib/report';
import ReportDialog from './ReportDialog';

/** Ngày của báo cáo mới nhất đã xem trên thiết bị này, theo từng loại. */
const LAST_SEEN_KEY = { daily: 'dash.notifications.lastSeen', weekly: 'dash.notifications.lastSeenWeekly' };
/** Chạm vào thông báo đẩy thì web mở với tham số này, giá trị là reportId (BE: report.service.ts). */
const OPEN_PARAM = 'notifications';

const STATUS_HINT = {
  on: 'Đang bật: báo cáo mỗi ngày, thêm báo cáo tuần vào thứ 7.',
  off: 'Đang tắt trên thiết bị này.',
  blocked: 'Trình duyệt đang chặn. Mở lại quyền thông báo cho trang này trong cài đặt trình duyệt.',
  'ios-install': 'Trên iPhone: bấm Chia sẻ, chọn Thêm vào MH chính, mở VCB BI từ màn hình chính rồi bật.',
  insecure: 'Chỉ bật được khi mở web bằng địa chỉ https.',
  unsupported: 'Trình duyệt này không hỗ trợ thông báo.',
};

function formatSentAt(iso) {
  const s = new Date(iso).toLocaleString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' });
  return `${s.slice(11, 16)} ${formatDay(s)}`;
}

function readLastSeen() {
  const read = (key) => {
    try {
      return localStorage.getItem(key) || '';
    } catch {
      return '';
    }
  };
  return { daily: read(LAST_SEEN_KEY.daily), weekly: read(LAST_SEEN_KEY.weekly) };
}

/** «Chốt 5,10 tỷ trong tuần (+7,6%) · Tồn xấu 29,4%, thêm 59 mã, đẩy đi 32 mã» */
function rowSummary(report) {
  const summary = summarizeReport(report);
  if (!summary.loaded.length) return 'Chưa lấy được số.';
  const { amount } = summary.revenue('closed', 'main');
  const change = report.kind === 'weekly' ? formatChange(amount, summary.revenue('closed', 'other').amount) : null;
  const period = report.kind === 'weekly' ? `trong tuần${change ? ` (${change})` : ''}` : 'từ đầu tháng';
  const stock = [
    `Tồn xấu ${fmt.pct(summary.badRatio)}`,
    summary.newCodeCount ? `thêm ${summary.newCodeCount} mã` : null,
    summary.clearedCodeCount ? `đẩy đi ${summary.clearedCodeCount} mã` : null,
  ];
  return `Chốt ${money(amount)} ${period} · ${stock.filter(Boolean).join(', ')}`;
}

/** Nút bật / tắt thông báo đẩy 9h sáng, chỉ áp dụng cho thiết bị đang dùng. */
function PushToggle({ username }) {
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => {
    let active = true;
    getPushStatus(username)
      .then((s) => active && setStatus(s))
      .catch(() => active && setStatus('off'));
    return () => {
      active = false;
    };
  }, [username]);

  const on = status === 'on';
  const canToggle = on || status === 'off';

  const toggle = () => {
    setBusy(true);
    setMessage(on ? '' : 'Đang bật, chọn Cho phép nếu trình duyệt hỏi.');
    (on ? turnOffPush(username) : turnOnPush(username))
      .then((next) => {
        setStatus(next);
        setMessage(!on && next === 'off' ? 'Chưa bật được: hãy chọn Cho phép khi trình duyệt hỏi.' : '');
      })
      .catch((e) => {
        console.warn('Không đổi được thông báo:', e?.message || e);
        setMessage(on ? 'Không tắt được, thử lại sau.' : 'Không bật được, thử lại sau.');
      })
      .finally(() => setBusy(false));
  };

  const sendTest = () => {
    setMessage('Đang gửi…');
    postJson('/api/notifications/test', {})
      .then((r) => setMessage(r.devices ? `Đã gửi tới ${r.devices} thiết bị.` : 'Chưa gửi được tới thiết bị nào.'))
      .catch(() => setMessage('Không gửi được, thử lại sau.'));
  };

  return (
    <div className="notif-toggle">
      <div>
        <b id="notifToggleLabel">Thông báo 9h sáng</b>
        <p className="notif-muted" role="status">
          {message || STATUS_HINT[status] || 'Đang kiểm tra…'}
          {on && !message ? (
            <button type="button" className="notif-link" onClick={sendTest}>Gửi thử</button>
          ) : null}
        </p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-labelledby="notifToggleLabel"
        className="notif-switch"
        disabled={!canToggle || busy}
        onClick={toggle}
      />
    </div>
  );
}

/** Một dòng trong danh sách báo cáo; bấm vào thì mở báo cáo đầy đủ. */
function ReportRow({ report, unread, onOpen }) {
  return (
    <button type="button" className={`notif-row${unread ? ' is-unread' : ''}`} onClick={onOpen}>
      <span className="notif-row-head">
        <b>{reportTitle(report)}</b>
        <span className="notif-muted">{formatSentAt(report.sent_at)}</span>
      </span>
      <span className="notif-muted">{rowSummary(report)}</span>
    </button>
  );
}

/** Chuông thông báo: nút bật / tắt thông báo đẩy và các báo cáo ngày, báo cáo tuần gần đây. Dấu đỏ khi có báo cáo chưa xem trên thiết bị này. */
export default function NotificationBell({ user, onOpenDash }) {
  const [open, setOpen] = useState(false);
  /** Mở từ thông báo đẩy: chờ tải xong thì bật đúng báo cáo đó, không có thì bật báo cáo mới nhất. */
  const [requestedId, setRequestedId] = useState(() => new URLSearchParams(window.location.search).get(OPEN_PARAM));
  const [openId, setOpenId] = useState(null);
  const [reports, setReports] = useState(null);
  const [failed, setFailed] = useState(false);
  const [lastSeen, setLastSeen] = useState(readLastSeen);
  const rootRef = useRef(null);

  const load = useCallback(() => {
    getJson('/api/notifications')
      .then((r) => {
        setReports(r.items);
        setFailed(false);
      })
      .catch(() => setFailed(true));
  }, []);

  useEffect(() => {
    load();
    const u = new URL(window.location.href);
    if (u.searchParams.has(OPEN_PARAM)) {
      u.searchParams.delete(OPEN_PARAM);
      window.history.replaceState(null, '', u);
    }
    const onVisible = () => {
      if (document.visibilityState === 'visible') load();
    };
    const onMessage = (e) => {
      if (e.data && e.data.type === 'notification') load();
    };
    document.addEventListener('visibilitychange', onVisible);
    navigator.serviceWorker?.addEventListener('message', onMessage);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      navigator.serviceWorker?.removeEventListener('message', onMessage);
    };
  }, [load]);

  useEffect(() => {
    if (requestedId == null || (!reports && !failed)) return;
    setRequestedId(null);
    const target = reports && (reports.find((r) => reportId(r) === requestedId) || reports[0]);
    if (target) setOpenId(reportId(target));
    else setOpen(true);
  }, [requestedId, reports, failed]);

  const isUnread = (r) => r.report_date > lastSeen[r.kind];
  const markSeen = (r) => {
    if (!isUnread(r)) return;
    setLastSeen({ ...lastSeen, [r.kind]: r.report_date });
    try {
      localStorage.setItem(LAST_SEEN_KEY[r.kind], r.report_date);
    } catch { /* bộ nhớ trình duyệt đầy */ }
  };

  useEffect(() => {
    if (!open) return undefined;
    const onDoc = (e) => {
      if (rootRef.current && !rootRef.current.contains(e.target)) setOpen(false);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const unread = (reports || []).some(isUnread);
  const openReport = openId && reports ? reports.find((r) => reportId(r) === openId) : null;
  const closeReport = () => {
    markSeen(openReport);
    setOpenId(null);
  };
  return (
    <div className="notif" ref={rootRef}>
      <button
        type="button"
        className="btn ghost notif-button"
        aria-expanded={open}
        aria-label={unread ? 'Thông báo, có báo cáo chưa xem' : 'Thông báo'}
        title="Thông báo"
        onClick={() => setOpen((v) => !v)}
      >
        <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
          <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
        </svg>
        {unread ? <span className="notif-dot" aria-hidden /> : null}
      </button>
      {open ? (
        // Trên điện thoại, vùng mờ quanh khung cũng thuộc .notif-panel: chạm vào đó thì đóng.
        <div className="notif-panel" role="dialog" aria-label="Thông báo" onClick={(e) => e.target === e.currentTarget && setOpen(false)}>
          <PushToggle username={user.username || user.email} />
          <div className="notif-list">
            {!reports && !failed ? <p className="notif-empty">Đang tải…</p> : null}
            {failed && !reports ? <p className="notif-empty">Không tải được báo cáo.</p> : null}
            {reports && !reports.length ? <p className="notif-empty">Chưa có báo cáo nào. Báo cáo đầu tiên sẽ có vào 9h sáng.</p> : null}
            {(reports || []).map((r) => (
              <ReportRow
                key={reportId(r)}
                report={r}
                unread={isUnread(r)}
                onOpen={() => {
                  setOpen(false);
                  setOpenId(reportId(r));
                }}
              />
            ))}
          </div>
        </div>
      ) : null}
      {openReport ? (
        <ReportDialog
          key={openId}
          report={openReport}
          onLater={() => setOpenId(null)}
          onClose={closeReport}
          onOpenDash={(range) => {
            closeReport();
            onOpenDash(range);
          }}
        />
      ) : null}
    </div>
  );
}
