import { fmt } from '../lib/format';

const COLORS = {
  chot: '#5b4cdb',
  xuat: '#3b82f6',
  thanh_cong: '#22c55e',
};

/**
 * layout=funnel: hình thang 3 tầng (cohort / nhóm đơn).
 * layout=split: phễu 2 phần — màu = đi tiếp trong kỳ; xám = mang từ trước (ngày phát sinh).
 * layout=columns: 3 cột (fallback).
 */
export default function FunnelVisual({
  stages = [],
  drops = [],
  layout = 'funnel',
  split = null,
  activeKey = '',
  onStageClick,
  onDropClick,
}) {
  if (layout === 'split' && split?.stages?.length) {
    const rows = split.stages;
    const maxDt = Math.max(...rows.map((s) => Number(s.dt) || 0), 1);
    const fromLabel = split.from ? String(split.from).slice(5).replace('-', '/') : '';
    const n = rows.length;
    const stageH = 46;
    const gap = 14;
    const vbW = 400;
    const padX = 12;
    const usable = vbW - padX * 2;
    const minW = usable * 0.4;
    const widths = rows.map((s) => {
      const w = ((Number(s.dt) || 0) / maxDt) * usable;
      return Math.max(minW, Math.min(usable, w));
    });
    const vbH = n * stageH + (n - 1) * gap + 4;
    const hatchId = 'funnel-carry-hatch';

    return (
      <div className="funnel-visual funnel-split-funnel">
        <div className="funnel-split-legend">
          <span className="funnel-split-leg">
            <i className="funnel-split-swatch within" /> Đi tiếp từ bước trên, trong kỳ
          </span>
          <span className="funnel-split-leg">
            <i className="funnel-split-swatch carry" /> Mang sang từ trước {fromLabel || 'kỳ'}
          </span>
        </div>
        <div className="funnel-col">
          <svg className="funnel-svg" viewBox={`0 0 ${vbW} ${vbH}`} role="img" aria-label="Phễu ngày phát sinh">
            <defs>
              <pattern id={hatchId} width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(-45)">
                <rect width="8" height="8" fill="#cbd5e1" />
                <line x1="0" y1="0" x2="0" y2="8" stroke="#94a3b8" strokeWidth="3" />
              </pattern>
            </defs>
            {rows.map((s, i) => {
              const wTop = widths[i];
              const wBot = widths[i + 1] != null ? widths[i + 1] : Math.max(minW, wTop * 0.82);
              const y = i * (stageH + gap);
              const xTop = (vbW - wTop) / 2;
              const xBot = (vbW - wBot) / 2;
              const color = s.color || COLORS[s.key] || COLORS.chot;
              const withinDt = Number(s.within?.dt) || 0;
              const carryDt = Number(s.carry?.dt) || 0;
              const totalDt = Math.max(Number(s.dt) || withinDt + carryDt, 1);
              const r = Math.max(0, Math.min(1, withinDt / totalDt));
              const midTop = xTop + wTop * r;
              const midBot = xBot + wBot * r;
              const withinPts = `${xTop},${y} ${midTop},${y} ${midBot},${y + stageH} ${xBot},${y + stageH}`;
              const carryPts = `${midTop},${y} ${xTop + wTop},${y} ${xBot + wBot},${y + stageH} ${midBot},${y + stageH}`;
              const cx = vbW / 2;
              const cy = y + stageH / 2;
              const bridgeY = y - gap / 2;
              const on = activeKey === s.key;
              return (
                <g
                  key={s.key || i}
                  className={onStageClick ? 'funnel-stage-hit' : undefined}
                  style={onStageClick ? { cursor: 'pointer' } : undefined}
                  onClick={() => onStageClick?.(s.key)}
                  opacity={activeKey && !on ? 0.55 : 1}
                >
                  {i > 0 ? (
                    <g>
                      <line
                        x1={vbW / 2}
                        y1={y - gap + 2}
                        x2={vbW / 2}
                        y2={y - 2}
                        stroke="#cbd5e1"
                        strokeWidth="1.5"
                        strokeDasharray="3 3"
                      />
                      <rect
                        x={cx - 78}
                        y={bridgeY - 8}
                        width={156}
                        height={16}
                        rx={8}
                        fill="#fff"
                        stroke="#e2e8f0"
                      />
                      <text
                        x={cx}
                        y={bridgeY + 3}
                        textAnchor="middle"
                        fontSize="9"
                        fontWeight="700"
                        fill="#475569"
                        fontFamily="Be Vietnam Pro, sans-serif"
                      >
                        {rows[i - 1]?.continue_pct == null
                          ? '—'
                          : `↓ ${(Number(rows[i - 1].continue_pct) * 100).toFixed(1)}% đi tiếp trong kỳ`}
                      </text>
                    </g>
                  ) : null}
                  {r > 0.002 ? (
                    <polygon points={withinPts} fill={color} stroke={on ? '#1e3a8a' : 'none'} strokeWidth={on ? 2 : 0} />
                  ) : null}
                  {r < 0.998 && carryDt > 0 ? <polygon points={carryPts} fill={`url(#${hatchId})`} /> : null}
                  {r <= 0.002 ? (
                    <polygon points={`${xTop},${y} ${xTop + wTop},${y} ${xBot + wBot},${y + stageH} ${xBot},${y + stageH}`} fill={color} />
                  ) : null}
                  <text
                    x={cx}
                    y={cy - 8}
                    textAnchor="middle"
                    fontSize="9"
                    fontWeight="600"
                    fill="#fff"
                    fontFamily="Be Vietnam Pro, sans-serif"
                    opacity="0.95"
                  >
                    DT {s.label}
                  </text>
                  <text
                    x={cx}
                    y={cy + 4}
                    textAnchor="middle"
                    fontSize="13"
                    fontWeight="800"
                    fill="#fff"
                    fontFamily="Be Vietnam Pro, sans-serif"
                  >
                    {fmt.money(s.dt)}
                  </text>
                  <text
                    x={cx}
                    y={cy + 16}
                    textAnchor="middle"
                    fontSize="9"
                    fill="#fff"
                    fontFamily="Be Vietnam Pro, sans-serif"
                    opacity="0.92"
                  >
                    {fmt.num(s.don)} đơn
                    {carryDt > 0
                      ? ` · ${fmt.num(s.within?.don || 0)}+${fmt.num(s.carry?.don || 0)}`
                      : ''}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>
        <div className="funnel-callouts">
          {rows.map((s) => {
            const side = s.side;
            if (!side || (!(side.don > 0) && !(side.dt > 0))) {
              return <div key={s.key} className="funnel-callout is-empty" />;
            }
            return (
              <div key={s.key} className="funnel-callout">
                <div className="funnel-callout-arrow" aria-hidden>
                  {side.tone === 'inflow' ? '+' : '→'}
                </div>
                <button
                  type="button"
                  className={`funnel-callout-card${
                    side.filterKey && activeKey === String(side.filterKey).split(':').pop() ? ' on' : ''
                  }${side.filterKey && onDropClick ? ' is-click' : ''}${
                    side.tone === 'inflow' ? ' tone-inflow' : ' tone-leak'
                  }`}
                  onClick={() => side.filterKey && onDropClick?.(side.filterKey)}
                >
                  <strong>
                    {side.tone === 'inflow' ? '+' : '~'} {fmt.money(Math.abs(side.dt || 0))}
                    {side.don != null ? ` (${fmt.num(Math.abs(side.don))} đơn)` : ''}
                  </strong>
                  <span>{side.label}</span>
                  {s.within?.don != null && s.carry?.don > 0 ? (
                    <span className="muted">
                      Trong kỳ {fmt.num(s.within.don)} · trước kỳ {fmt.num(s.carry.don)}
                    </span>
                  ) : null}
                </button>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  if (!stages.length) return null;

  if (layout === 'columns') {
    return (
      <div className="funnel-visual funnel-columns">
        <div className="pheo-stage-cols">
          {stages.map((s) => {
            const on = activeKey === s.key;
            return (
              <button
                key={s.key}
                type="button"
                className={`pheo-stage-col${on ? ' on' : ''}${onStageClick ? ' is-click' : ''}`}
                style={{ borderTopColor: COLORS[s.key] || COLORS.chot }}
                onClick={() => onStageClick?.(s.key)}
              >
                <div className="pheo-stage-title">{s.title || s.label}</div>
                <div className="pheo-stage-dt">{fmt.money(s.dt)}</div>
                <div className="pheo-stage-don muted">{fmt.num(s.don)} đơn</div>
                {s.pct_tren != null && s.key !== 'chot' ? (
                  <div className="pheo-stage-pct muted">
                    DT {fmt.pct(s.pct_tren)}
                    {s.pct_don != null ? ` · đơn ${fmt.pct(s.pct_don)}` : ''} so với bước trước
                  </div>
                ) : null}
              </button>
            );
          })}
        </div>
        <div className="funnel-callouts funnel-callouts-cols">
          {drops.map((d, i) =>
            d ? (
              <div key={i} className="funnel-callout">
                <button
                  type="button"
                  className={`funnel-callout-card${
                    d.filterKey && activeKey === String(d.filterKey).split(':').pop() ? ' on' : ''
                  }${d.filterKey && onDropClick ? ' is-click' : ''}`}
                  title={d.tip || d.hint || undefined}
                  onClick={() => d.filterKey && onDropClick?.(d.filterKey)}
                >
                  <strong>
                    {d.overflow
                      ? `+ ${fmt.money(Math.abs(d.dt))}`
                      : d.dt > 0
                        ? `~ ${fmt.money(d.dt)}`
                        : '—'}
                    {d.don != null ? ` (${fmt.num(Math.abs(d.don))} đơn)` : ''}
                  </strong>
                  <span>
                    {d.label}
                    {d.tip ? <span className="kpi-tip"> ⓘ</span> : null}
                  </span>
                  {d.hint && !d.tip ? <span className="muted">{d.hint}</span> : null}
                </button>
              </div>
            ) : (
              <div key={i} className="funnel-callout is-empty" />
            )
          )}
        </div>
      </div>
    );
  }

  const maxDt = Math.max(...stages.map((s) => Number(s.dt) || 0), 1);
  const n = stages.length;
  const stageH = 46;
  const gap = 14;
  const vbW = 400;
  const padX = 12;
  const usable = vbW - padX * 2;
  const minW = usable * 0.4;

  const widths = stages.map((s) => {
    const w = ((Number(s.dt) || 0) / maxDt) * usable;
    return Math.max(minW, Math.min(usable, w));
  });

  const vbH = n * stageH + (n - 1) * gap + 4;

  return (
    <div className="funnel-visual">
      <div className="funnel-col">
        <svg className="funnel-svg" viewBox={`0 0 ${vbW} ${vbH}`} role="img" aria-label="Phễu doanh thu">
          {stages.map((s, i) => {
            const wTop = widths[i];
            const wBot = widths[i + 1] != null ? widths[i + 1] : Math.max(minW, wTop * 0.82);
            const y = i * (stageH + gap);
            const xTop = (vbW - wTop) / 2;
            const xBot = (vbW - wBot) / 2;
            const color = COLORS[s.key] || s.color || COLORS.chot;
            const pts = `${xTop},${y} ${xTop + wTop},${y} ${xBot + wBot},${y + stageH} ${xBot},${y + stageH}`;
            const cx = vbW / 2;
            const cy = y + stageH / 2;
            const pct = i === 0 ? null : s.pct_tren;
            const bridgeY = y - gap / 2;

            const on = activeKey === s.key;
            return (
              <g
                key={s.key || i}
                className={onStageClick ? 'funnel-stage-hit' : undefined}
                style={onStageClick ? { cursor: 'pointer' } : undefined}
                onClick={() => onStageClick?.(s.key)}
                opacity={activeKey && !on ? 0.55 : 1}
              >
                {i > 0 ? (
                  <g>
                    <line
                      x1={vbW / 2}
                      y1={y - gap + 2}
                      x2={vbW / 2}
                      y2={y - 2}
                      stroke="#cbd5e1"
                      strokeWidth="1.5"
                      strokeDasharray="3 3"
                    />
                    <rect
                      x={cx - 70}
                      y={bridgeY - 8}
                      width={140}
                      height={16}
                      rx={8}
                      fill="#fff"
                      stroke="#e2e8f0"
                    />
                    <text
                      x={cx}
                      y={bridgeY + 3}
                      textAnchor="middle"
                      fontSize="9"
                      fontWeight="700"
                      fill="#475569"
                      fontFamily="Be Vietnam Pro, sans-serif"
                    >
                      {pct == null
                        ? '—'
                        : `${(Number(pct) * 100).toFixed(1)}% so với ${stages[i - 1].label}`}
                    </text>
                  </g>
                ) : null}
                <polygon points={pts} fill={color} stroke={on ? '#1e3a8a' : 'none'} strokeWidth={on ? 3 : 0} />
                <text
                  x={cx}
                  y={cy - 8}
                  textAnchor="middle"
                  fontSize="9"
                  fontWeight="600"
                  fill="#fff"
                  fontFamily="Be Vietnam Pro, sans-serif"
                  opacity="0.95"
                >
                  {s.title || `DT ${s.label}`}
                </text>
                <text
                  x={cx}
                  y={cy + 4}
                  textAnchor="middle"
                  fontSize="13"
                  fontWeight="800"
                  fill="#fff"
                  fontFamily="Be Vietnam Pro, sans-serif"
                >
                  {fmt.money(s.dt)}
                </text>
                <text
                  x={cx}
                  y={cy + 16}
                  textAnchor="middle"
                  fontSize="9"
                  fill="#fff"
                  fontFamily="Be Vietnam Pro, sans-serif"
                  opacity="0.92"
                >
                  {fmt.num(s.don)} đơn
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      <div className="funnel-callouts">
        {drops.map((d, i) =>
          d ? (
            <div key={i} className="funnel-callout">
              <div className="funnel-callout-arrow" aria-hidden>
                →
              </div>
              <button
                type="button"
                className={`funnel-callout-card${
                  d.filterKey && activeKey === String(d.filterKey).split(':').pop() ? ' on' : ''
                }${d.filterKey && onDropClick ? ' is-click' : ''}`}
                title={d.tip || d.hint || undefined}
                onClick={() => d.filterKey && onDropClick?.(d.filterKey)}
              >
                <strong>
                  {d.overflow
                    ? `+ ${fmt.money(Math.abs(d.dt))}`
                    : d.dt > 0
                      ? `~ ${fmt.money(d.dt)}`
                      : '—'}
                  {d.don != null ? ` (${fmt.num(Math.abs(d.don))} đơn)` : ''}
                </strong>
                <span>
                  {d.label}
                  {d.tip ? <span className="kpi-tip"> ⓘ</span> : null}
                </span>
                {d.hint && !d.tip ? <span className="muted">{d.hint}</span> : null}
              </button>
            </div>
          ) : (
            <div key={i} className="funnel-callout is-empty" />
          )
        )}
      </div>
    </div>
  );
}
