import { fmt } from '../lib/format';

function Sparkline({ values = [], color = '#5b4cdb', stretch = false }) {
  const w = 88;
  const h = 36;
  const nums = values.map((v) => Number(v) || 0);
  if (!nums.length) {
    return <svg className="kpi-spark" viewBox={`0 0 ${w} ${h}`} aria-hidden />;
  }
  const min = Math.min(...nums);
  const max = Math.max(...nums);
  const span = max - min || 1;
  const step = nums.length > 1 ? w / (nums.length - 1) : w;
  const pts = nums.map((v, i) => {
    const x = i * step;
    const y = h - 4 - ((v - min) / span) * (h - 8);
    return [x, y];
  });
  const line = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const area = `${line} L${w},${h} L0,${h} Z`;
  return (
    <svg
      className="kpi-spark"
      viewBox={`0 0 ${w} ${h}`}
      preserveAspectRatio={stretch ? 'none' : undefined}
      aria-hidden
    >
      <defs>
        <linearGradient id={`spark-fill-${color.replace('#', '')}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.35" />
          <stop offset="100%" stopColor={color} stopOpacity="0.02" />
        </linearGradient>
      </defs>
      <path d={area} fill={`url(#spark-fill-${color.replace('#', '')})`} />
      <path d={line} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect={stretch ? 'non-scaling-stroke' : undefined} />
    </svg>
  );
}

/** KPI có sparkline + % (hoặc delta tuyệt đối) so với kỳ trước cùng độ dài bộ lọc. */
export default function SparkKpi({
  label,
  tip,
  value,
  sub,
  icon,
  tone,
  color = '#5b4cdb',
  pct,
  delta,
  deltaSuffix = '',
  spark = [],
  compareHint = 'vs kỳ trước',
  onClick,
  onDoubleClick,
  className = '',
  sparkStretch = false,
}) {
  const useDelta = delta != null;
  const metric = useDelta ? Number(delta) : pct;
  const up = metric != null && metric > 0;
  const down = metric != null && metric < 0;
  const flat = metric != null && metric === 0;
  const clickable = typeof onClick === 'function' || typeof onDoubleClick === 'function';
  return (
    <div
      className={`kpi kpi-spark-card ${tone || ''} ${clickable ? 'kpi-clickable' : ''} ${className}`.trim()}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
      role={clickable ? 'button' : undefined}
      tabIndex={clickable ? 0 : undefined}
      onKeyDown={
        clickable
          ? (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onClick(e);
              }
            }
          : undefined
      }
    >
      <div className="kpi-head">
        <span className="label">
          {label}
          {tip ? (
            <span className="kpi-tip" title={tip}>
              ⓘ
            </span>
          ) : null}
        </span>
        <span className="kpi-ico" aria-hidden>
          {icon}
        </span>
      </div>
      <div className="value">{value}</div>
      {sub ? <div className="kpi-sub">{sub}</div> : null}
      <div className="kpi-trend-row">
        <div className={`kpi-delta ${up ? 'up' : ''} ${down ? 'down' : ''}`.trim()}>
          {metric == null ? (
            <span className="muted">—</span>
          ) : useDelta ? (
            <>
              <span className="kpi-delta-main">
                <span aria-hidden>{up ? '↑' : down ? '↓' : '→'}</span>{' '}
                {flat ? '0' : `${up ? '+' : ''}${fmt.num(metric)}`}
                {deltaSuffix ? ` ${deltaSuffix}` : ''}
              </span>
              <span className="kpi-delta-hint">{compareHint}</span>
            </>
          ) : (
            <>
              <span className="kpi-delta-main">
                <span aria-hidden>{up || flat ? '↑' : '↓'}</span>{' '}
                {up || flat ? '+' : ''}
                {fmt.pct(metric).replace('%', '')}%
              </span>
              <span className="kpi-delta-hint">{compareHint}</span>
            </>
          )}
        </div>
        <Sparkline values={spark} color={color} stretch={sparkStretch} />
      </div>
    </div>
  );
}
