import { fmt } from '../lib/format';

const COLORS = {
  chot: '#5b4cdb',
  xuat: '#3b82f6',
  thanh_cong: '#22c55e',
};

/** Màu mock phát sinh — royal / sky / emerald. */
const DARK_COLORS = {
  chot: '#1a4db3',
  xuat: '#0095f6',
  thanh_cong: '#00a86b',
};

const STAGE_TITLE = { chot: 'DT chốt', xuat: 'Đơn xuất', thanh_cong: 'Thành công' };

function DarkFunnel({
  stages,
  drops,
  activeKey,
  onStageClick,
  onDropClick,
  title = 'Phễu doanh thu',
  rateSub = '(so với đơn chốt)',
  leakTitle = 'Tồn đọng sau xuất',
}) {
  const maxDt = Math.max(...stages.map((s) => Number(s.dt) || 0), 1);
  const n = stages.length;
  const stageH = 44;
  const gap = 8;
  const vbW = 420;
  const padX = 6;
  const usable = vbW - padX * 2;
  const minW = usable * 0.52;
  const widths = stages.map((s) => {
    const w = ((Number(s.dt) || 0) / maxDt) * usable;
    return Math.max(minW, Math.min(usable, w));
  });
  const vbH = n * stageH + (n - 1) * gap + 2;

  const chot = stages.find((s) => s.key === 'chot') || stages[0] || {};
  const xuat = stages.find((s) => s.key === 'xuat') || stages[1] || {};
  const tc = stages.find((s) => s.key === 'thanh_cong') || stages[2] || {};
  const donChot = Number(chot.don) || 0;
  const donXuat = Number(xuat.don) || 0;
  const donTc = Number(tc.don) || 0;
  const rateDon = donChot ? donTc / donChot : null;

  const leakDrop =
    drops.find((d) => d && /chưa tc|chua tc|chưa TC|tồn đọng/i.test(String(d.label || ''))) ||
    drops.find((d) => d && String(d.filterKey || '').includes('xuat')) ||
    null;
  const chuaTcDon =
    leakDrop?.don != null ? Math.abs(Number(leakDrop.don) || 0) : Math.max(0, donXuat - donTc);
  const chuaTcPctChot = donChot ? chuaTcDon / donChot : null;

  const gaugeR = 28;
  const gaugeC = 2 * Math.PI * gaugeR;
  const gaugePct = rateDon == null ? 0 : Math.max(0, Math.min(1, Number(rateDon)));
  const gaugeDash = `${gaugeC * gaugePct} ${gaugeC}`;

  const stepCards = [];
  for (let i = 1; i < n; i += 1) {
    const prev = stages[i - 1];
    const cur = stages[i];
    const pctDon = Number(prev.don) > 0 ? Number(cur.don) / Number(prev.don) : null;
    stepCards.push({
      pctDon,
      fromDon: Number(prev.don) || 0,
      toDon: Number(cur.don) || 0,
    });
  }

  return (
    <div className="funnel-visual funnel-dark">
      <div className="funnel-dark-head">
        <span className="funnel-dark-head-ico" aria-hidden>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
            <path d="M3 4h18l-3.5 6H6.5L3 4z" fill="#1a4db3" />
            <path d="M6.5 10h11L15 16H9l-2.5-6z" fill="#0095f6" />
            <path d="M9 16h6l-1.2 4H10.2L9 16z" fill="#00a86b" />
          </svg>
        </span>
        <h2 className="funnel-dark-title">{title}</h2>
      </div>
      <div className="funnel-dark-body">
        <div className="funnel-dark-left">
          <div className="funnel-col">
            <svg className="funnel-svg" viewBox={`0 0 ${vbW} ${vbH}`} role="img" aria-label="Phễu doanh thu">
              {stages.map((s, i) => {
                const wTop = widths[i];
                const wBot = widths[i + 1] != null ? widths[i + 1] : Math.max(minW, wTop * 0.78);
                const y = i * (stageH + gap);
                const xTop = (vbW - wTop) / 2;
                const xBot = (vbW - wBot) / 2;
                const color = DARK_COLORS[s.key] || s.color || DARK_COLORS.chot;
                const pts = `${xTop},${y} ${xTop + wTop},${y} ${xBot + wBot},${y + stageH} ${xBot},${y + stageH}`;
                const cx = vbW / 2;
                const cy = y + stageH / 2;
                const on = activeKey === s.key;
                const stageTitle = s.title || STAGE_TITLE[s.key] || s.label;
                return (
                  <g
                    key={s.key || i}
                    className={onStageClick ? 'funnel-stage-hit' : undefined}
                    style={onStageClick ? { cursor: 'pointer' } : undefined}
                    onClick={() => onStageClick?.(s.key)}
                    opacity={activeKey && !on ? 0.55 : 1}
                  >
                    <polygon
                      points={pts}
                      fill={color}
                      stroke={on ? '#0f2f6d' : 'none'}
                      strokeWidth={on ? 2 : 0}
                    />
                    <text
                      x={cx}
                      y={cy - 9}
                      textAnchor="middle"
                      fontSize="10"
                      fontWeight="600"
                      fill="#fff"
                      fontFamily="Be Vietnam Pro, sans-serif"
                      opacity="0.95"
                    >
                      {stageTitle}
                    </text>
                    <text
                      x={cx}
                      y={cy + 5}
                      textAnchor="middle"
                      fontSize="14"
                      fontWeight="800"
                      fill="#fff"
                      fontFamily="Be Vietnam Pro, sans-serif"
                    >
                      {fmt.num(s.don)} đơn
                    </text>
                    <text
                      x={cx}
                      y={cy + 18}
                      textAnchor="middle"
                      fontSize="10"
                      fill="#fff"
                      fontFamily="Be Vietnam Pro, sans-serif"
                      opacity="0.92"
                    >
                      {fmt.money(s.dt)}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>
        </div>

        <div className="funnel-dark-steps">
          {stepCards.map((step, i) => (
            <div key={i} className="funnel-dark-step">
              <div className="funnel-dark-step-card">
                <strong>
                  → {step.pctDon == null ? '—' : fmt.pct(step.pctDon).replace('%', '')}%
                </strong>
                <span>
                  ({fmt.num(step.fromDon)} → {fmt.num(step.toDon)})
                </span>
              </div>
            </div>
          ))}
        </div>

        <div className="funnel-dark-side">
          <div className="funnel-dark-rate">
            <svg className="funnel-dark-gauge" viewBox="0 0 72 72" aria-hidden>
              <circle cx="36" cy="36" r={gaugeR} fill="none" stroke="#dbeafe" strokeWidth="7" />
              <circle
                cx="36"
                cy="36"
                r={gaugeR}
                fill="none"
                stroke="#00a86b"
                strokeWidth="7"
                strokeLinecap="round"
                strokeDasharray={gaugeDash}
                transform="rotate(-90 36 36)"
              />
              <text
                x="36"
                y="40"
                textAnchor="middle"
                fontSize="13"
                fontWeight="800"
                fill="#0f172a"
                fontFamily="Be Vietnam Pro, sans-serif"
              >
                {rateDon == null ? '—' : fmt.pct(rateDon)}
              </text>
            </svg>
            <div className="funnel-dark-rate-label">Tỷ lệ thành công</div>
            <div className="funnel-dark-rate-sub">{rateSub}</div>
          </div>

          <button
            type="button"
            className={`funnel-dark-leak${
              leakDrop?.filterKey && activeKey === String(leakDrop.filterKey).split(':').pop() ? ' on' : ''
            }${leakDrop?.filterKey && onDropClick ? ' is-click' : ''}`}
            title={leakDrop?.tip || leakDrop?.hint || undefined}
            onClick={() => leakDrop?.filterKey && onDropClick?.(leakDrop.filterKey)}
          >
            <div className="funnel-dark-leak-title">
              <span className="funnel-dark-leak-ico" aria-hidden>
                <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M10 2h4a2 2 0 012 2v1h3a2 2 0 012 2v3H3V7a2 2 0 012-2h3V4a2 2 0 012-2zm0 3h4V4h-4v1zM3 12h18v7a2 2 0 01-2 2H5a2 2 0 01-2-2v-7z" />
                </svg>
              </span>
              {leakTitle}
            </div>
            <div className="funnel-dark-leak-value">{fmt.num(chuaTcDon)} đơn</div>
            <div className="funnel-dark-leak-sub">
              {chuaTcPctChot == null ? '—' : `(${fmt.pct(chuaTcPctChot)})`}
            </div>
            <div className="funnel-dark-leak-break">Giao — · Hoàn — · Hủy —</div>
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * layout=funnel: hình thang cohort (nhóm đơn).
 * layout=dark / split: phễu tối theo ngày phát sinh (mock).
 * layout=columns: 3 cột (fallback).
 */
export default function FunnelVisual({
  stages = [],
  drops = [],
  layout = 'funnel',
  activeKey = '',
  onStageClick,
  onDropClick,
  title,
  rateSub,
  leakTitle,
}) {
  if ((layout === 'dark' || layout === 'split' || layout === 'funnel') && stages.length) {
    return (
      <DarkFunnel
        stages={stages}
        drops={drops}
        activeKey={activeKey}
        onStageClick={onStageClick}
        onDropClick={onDropClick}
        title={title}
        rateSub={rateSub}
        leakTitle={leakTitle}
      />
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
                  <div className="pheo-stage-pct muted">DT {fmt.pct(s.pct_tren)} so với bước trước</div>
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
