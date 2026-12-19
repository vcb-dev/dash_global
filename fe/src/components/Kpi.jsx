export default function Kpi({ label, tip, value, sub, tone, icon, className = '', onClick, hoverTitle }) {
  const clickable = typeof onClick === 'function';
  return (
    <div
      className={`kpi${tone ? ` ${tone}` : ''}${icon ? ' kpi-with-ico' : ''}${clickable ? ' kpi-clickable' : ''} ${className}`.trim()}
      onClick={onClick}
      title={hoverTitle || undefined}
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
        <div className="label">
          {label}
          {tip ? (
            <span className="kpi-tip" title={tip}>
              ⓘ
            </span>
          ) : null}
        </div>
        {icon ? <div className={`kpi-ico${tone ? ` tone-${tone}` : ''}`}>{icon}</div> : null}
      </div>
      <div className="value">{value}</div>
      {sub ? <div className="kpi-sub">{sub}</div> : null}
    </div>
  );
}
