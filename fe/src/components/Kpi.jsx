export default function Kpi({ label, value, sub, tone, icon, className = '' }) {
  return (
    <div className={`kpi${tone ? ` ${tone}` : ''}${icon ? ' kpi-with-ico' : ''} ${className}`.trim()}>
      <div className="kpi-head">
        <div className="label">{label}</div>
        {icon ? <div className={`kpi-ico${tone ? ` tone-${tone}` : ''}`}>{icon}</div> : null}
      </div>
      <div className="value">{value}</div>
      {sub ? <div className="kpi-sub">{sub}</div> : null}
    </div>
  );
}
