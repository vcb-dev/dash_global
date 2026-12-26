import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

const VI_MONTHS = [
  'Th 01', 'Th 02', 'Th 03', 'Th 04', 'Th 05', 'Th 06',
  'Th 07', 'Th 08', 'Th 09', 'Th 10', 'Th 11', 'Th 12',
];

function parseYmd(s) {
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const [y, m, d] = s.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}
function formatVi(ymd) {
  const dt = parseYmd(ymd);
  if (!dt) return '—';
  const d = dt.getUTCDate();
  const m = dt.getUTCMonth() + 1;
  const y = dt.getUTCFullYear();
  return `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}/${y}`;
}
function todayVnYmd() {
  return new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' }).slice(0, 10);
}
function pad(n) { return String(n).padStart(2, '0'); }
function ymdOf(dt) {
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}
function addDays(ymd, n) {
  const dt = parseYmd(ymd);
  dt.setUTCDate(dt.getUTCDate() + n);
  return ymdOf(dt);
}
function startOfMonth(ymd) {
  const dt = parseYmd(ymd);
  return ymdOf(new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), 1)));
}
function endOfMonth(ymd) {
  const dt = parseYmd(ymd);
  return ymdOf(new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + 1, 0)));
}
function startOfWeek(ymd) {
  const dt = parseYmd(ymd);
  const dow = (dt.getUTCDay() + 6) % 7;
  dt.setUTCDate(dt.getUTCDate() - dow);
  return ymdOf(dt);
}

function clamp(ymd, bounds) {
  const today = todayVnYmd();
  let v = ymd;
  if (v > today) v = today;
  if (bounds?.min && v < bounds.min) v = bounds.min;
  if (bounds?.max && v > bounds.max) v = bounds.max;
  return v;
}

/** «Đến nay» trên dash = ngày cuối đã đủ dữ liệu (API trả về ở bounds.max), thường là hôm qua. */
export function effectiveTodayYmd(bounds) {
  const t = todayVnYmd();
  if (bounds?.max && bounds.max < t) return bounds.max;
  return t;
}

/** Tên ngày so với hôm nay thật, để mốc dữ liệu là hôm qua thì không ghi «Hôm nay». */
function tenNgay(ymd) {
  const t = todayVnYmd();
  if (ymd === t) return 'Hôm nay';
  if (ymd === addDays(t, -1)) return 'Hôm qua';
  if (ymd === addDays(t, -2)) return 'Hôm kia';
  return `Ngày ${formatVi(ymd).slice(0, 5)}`;
}

const PRESETS = [
  { key: 'today', label: (eff) => tenNgay(eff), calc: (eff) => [eff, eff] },
  { key: 'yesterday', label: (eff) => tenNgay(addDays(eff, -1)), calc: (eff) => [addDays(eff, -1), addDays(eff, -1)] },
  { key: '7d', label: '7 ngày qua', calc: (eff) => [addDays(eff, -6), eff] },
  { key: '30d', label: '30 ngày qua', calc: (eff) => [addDays(eff, -29), eff] },
  { key: '90d', label: '90 ngày qua', calc: (eff) => [addDays(eff, -89), eff] },
  {
    key: 'last-month',
    label: 'Tháng trước',
    calc: (eff) => {
      const today = parseYmd(eff);
      const first = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 1, 1));
      const last = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 0));
      return [ymdOf(first), ymdOf(last)];
    },
  },
  { key: 'this-week', label: 'Đầu tuần đến nay', calc: (eff) => [startOfWeek(eff), eff] },
  { key: 'this-month', label: 'Đầu tháng đến nay', calc: (eff) => [startOfMonth(eff), eff] },
];

export function defaultWeekToTodayRange(bounds) {
  const t = effectiveTodayYmd(bounds);
  return { from: startOfWeek(t), to: t };
}

export default function DateRangeField({ from, to, onApply, bounds }) {
  const rootRef = useRef(null);
  const popRef = useRef(null);
  const [open, setOpen] = useState(false);
  const [draftFrom, setDraftFrom] = useState(from);
  const [draftTo, setDraftTo] = useState(to);
  const [hover, setHover] = useState(null);
  /** Lần bấm tiếp theo chọn ngày bắt đầu ('start') hay ngày kết thúc ('end'). */
  const [picking, setPicking] = useState('start');
  const todayYmd = todayVnYmd();

  const [viewLeft, setViewLeft] = useState(() => {
    const d = parseYmd(from) || new Date();
    return { y: d.getUTCFullYear(), m: d.getUTCMonth() };
  });

  useEffect(() => {
    if (open) {
      setDraftFrom(from);
      setDraftTo(to);
      setPicking('start');
      const d = parseYmd(from) || new Date();
      setViewLeft({ y: d.getUTCFullYear(), m: d.getUTCMonth() });
    }
  }, [open, from, to]);

  useEffect(() => {
    if (!open) return;
    function onDoc(e) { if (rootRef.current && !rootRef.current.contains(e.target)) setOpen(false); }
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

  // Mở từ mép trái ô ngày; thiếu chỗ bên phải thì dịch sang trái cho vừa màn hình.
  useLayoutEffect(() => {
    if (!open) return undefined;
    function canh() {
      const pop = popRef.current;
      if (!pop || !rootRef.current) return;
      const goc = rootRef.current.getBoundingClientRect().left;
      const rong = document.documentElement.clientWidth;
      const trai = Math.max(8, Math.min(goc, rong - pop.offsetWidth - 8));
      pop.style.left = `${trai - goc}px`;
    }
    canh();
    window.addEventListener('resize', canh);
    return () => window.removeEventListener('resize', canh);
  }, [open]);

  function navMonth(delta) {
    setViewLeft((v) => {
      const d = new Date(Date.UTC(v.y, v.m + delta, 1));
      return { y: d.getUTCFullYear(), m: d.getUTCMonth() };
    });
  }

  function isValid(ymd) {
    if (!ymd) return false;
    if (ymd > todayYmd) return false;
    if (bounds?.min && ymd < bounds.min) return false;
    if (bounds?.max && ymd > bounds.max) return false;
    return true;
  }

  function pickDay(ymd) {
    if (!isValid(ymd)) return;
    // Bấm lần 1 = ngày bắt đầu, lần 2 = ngày kết thúc (bấm ngày trước ngày bắt đầu thì đổi chỗ).
    if (picking === 'start' || !draftFrom) {
      setDraftFrom(ymd);
      setDraftTo(ymd);
      setPicking('end');
      return;
    }
    if (ymd < draftFrom) {
      setDraftTo(draftFrom);
      setDraftFrom(ymd);
    } else {
      setDraftTo(ymd);
    }
    setPicking('start');
  }

  function applyPreset(p) {
    const eff = effectiveTodayYmd(bounds);
    const [f, t] = p.calc(eff);
    let cf = clamp(f, bounds);
    let ct = clamp(t, bounds);
    if (cf > ct) cf = ct;
    setDraftFrom(cf);
    setDraftTo(ct);
    setPicking('start');
    const d = parseYmd(cf);
    setViewLeft({ y: d.getUTCFullYear(), m: d.getUTCMonth() });
  }

  function apply() {
    onApply(draftFrom, draftTo);
    setOpen(false);
  }

  function renderMonth(view) {
    const { y, m } = view;
    const first = new Date(Date.UTC(y, m, 1));
    const startDow = (first.getUTCDay() + 6) % 7;
    const dim = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    const cells = [];
    for (let i = 0; i < startDow; i++) {
      const prev = new Date(Date.UTC(y, m, -startDow + i + 1));
      cells.push({ ymd: ymdOf(prev), day: prev.getUTCDate(), muted: true });
    }
    for (let d = 1; d <= dim; d++) {
      cells.push({ ymd: `${y}-${pad(m + 1)}-${pad(d)}`, day: d, muted: false });
    }
    while (cells.length % 7 !== 0) {
      const idx = cells.length - (startDow + dim) + 1;
      const nx = new Date(Date.UTC(y, m + 1, idx));
      cells.push({ ymd: ymdOf(nx), day: nx.getUTCDate(), muted: true });
    }
    return cells;
  }

  const viewRight = useMemo(() => {
    const d = new Date(Date.UTC(viewLeft.y, viewLeft.m + 1, 1));
    return { y: d.getUTCFullYear(), m: d.getUTCMonth() };
  }, [viewLeft]);

  function Month({ view }) {
    const cells = renderMonth(view);
    const inRange = (ymd) => {
      if (!draftFrom || !draftTo) return false;
      const lo = draftFrom <= draftTo ? draftFrom : draftTo;
      let hi = draftFrom <= draftTo ? draftTo : draftFrom;
      if (picking === 'end' && hover && hover >= lo) hi = hover;
      return ymd >= lo && ymd <= hi;
    };
    return (
      <div className="drf-month">
        <div className="drf-month-title">{VI_MONTHS[view.m]}  {view.y}</div>
        <div className="drf-dow">
          {['T2','T3','T4','T5','T6','T7','CN'].map((d) => <span key={d}>{d}</span>)}
        </div>
        <div className="drf-grid">
          {cells.map((c, i) => {
            const disabled = !isValid(c.ymd);
            const isStart = c.ymd === draftFrom;
            const isEnd = c.ymd === draftTo;
            const inR = inRange(c.ymd);
            return (
              <button
                key={i}
                type="button"
                className={[
                  'drf-day',
                  c.muted ? 'is-muted' : '',
                  disabled ? 'is-disabled' : '',
                  inR ? 'is-in-range' : '',
                  isStart ? 'is-start' : '',
                  isEnd ? 'is-end' : '',
                ].filter(Boolean).join(' ')}
                disabled={disabled}
                onMouseEnter={() => setHover(c.ymd)}
                onMouseLeave={() => setHover(null)}
                onClick={() => pickDay(c.ymd)}
              >
                {c.day}
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  const label = `${formatVi(from)} - ${formatVi(to)}`;

  return (
    <div className="drf-wrap" ref={rootRef}>
      <button
        type="button"
        className="drf-trigger"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="drf-icon" aria-hidden="true" />
        <span>{label}</span>
      </button>
      {open ? (
        <div className="drf-pop" ref={popRef} role="dialog" aria-label="Chọn khoảng ngày">
          <ul className="drf-presets">
            {PRESETS.map((p) => {
              const eff = effectiveTodayYmd(bounds);
              const [f, t] = p.calc(eff);
              const active = clamp(f, bounds) === draftFrom && clamp(t, bounds) === draftTo;
              return (
                <li key={p.key}>
                  <button
                    type="button"
                    className={`drf-preset${active ? ' is-active' : ''}`}
                    onClick={() => applyPreset(p)}
                  >
                    {typeof p.label === 'function' ? p.label(eff) : p.label}
                  </button>
                </li>
              );
            })}
          </ul>
          <div className="drf-cal">
            <div className="drf-cal-head">
              <input
                className="drf-input"
                value={formatVi(draftFrom)}
                readOnly
              />
              <span className="drf-arrow">→</span>
              <input
                className="drf-input"
                value={formatVi(draftTo)}
                readOnly
              />
              <div className="drf-nav">
                <button type="button" className="drf-nav-btn" onClick={() => navMonth(-12)}>«</button>
                <button type="button" className="drf-nav-btn" onClick={() => navMonth(-1)}>‹</button>
                <button type="button" className="drf-nav-btn" onClick={() => navMonth(1)}>›</button>
                <button type="button" className="drf-nav-btn" onClick={() => navMonth(12)}>»</button>
              </div>
            </div>
            <div className="drf-months">
              <Month view={viewLeft} />
              <Month view={viewRight} />
            </div>
            <div className="drf-foot">
              <div className="drf-foot-left" />
              <div className="drf-foot-right">
                <button type="button" className="drf-btn" onClick={() => setOpen(false)}>Đóng</button>
                <button type="button" className="drf-btn drf-btn-primary" onClick={apply}>Áp dụng</button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
