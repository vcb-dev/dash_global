import { useEffect, useRef } from 'react';
import { fmt } from '../lib/format';

/** Video của một mã theo từng team; bấm vào team để xem từng kênh. */
export default function XemTeam({ sp, tenDv, onDong }) {
  const ref = useRef(null);
  useEffect(() => {
    if (sp && !ref.current.open) ref.current.showModal();
  }, [sp]);
  if (!sp) return null;
  const max = Math.max(1, ...sp.teams.map((t) => t.view));
  return (
    <dialog ref={ref} className="dvkd-xem dvkd-team" onCancel={onDong} onClick={(e) => e.target === ref.current && onDong()}>
      <div className="dvkd-xem-trong">
        <button type="button" className="dvkd-xem-dong" aria-label="Đóng" onClick={onDong}>
          ×
        </button>
        <h3>
          {sp.spu_key} · {fmt.num(sp.video)} video · {fmt.num(sp.view)} lượt xem
        </h3>
        <p className="dvkd-phu">{sp.ten_san_pham}</p>
        <div className="dvkd-team-ds">
          {sp.teams.map((t) => (
            <details key={t.dv} open={sp.teams.length === 1}>
              <summary>
                <span className="dvkd-team-tat" aria-hidden>
                  {tenDv(t.dv).slice(0, 2).toUpperCase()}
                </span>
                <span className="dvkd-team-giua">
                  <strong>{tenDv(t.dv)}</strong>
                  <span className="dvkd-phu">
                    {fmt.num(t.video)} video · {fmt.num(t.kenh.length)} kênh
                  </span>
                  <span className="dvkd-team-thanh">
                    <i style={{ width: `${(t.view / max) * 100}%` }} />
                  </span>
                </span>
                <span className="dvkd-team-view">
                  <strong>{fmt.num(t.view)}</strong>
                  <span className="dvkd-phu">lượt xem</span>
                </span>
              </summary>
              <ul>
                {[...t.kenh]
                  .sort((a, b) => b.view - a.view)
                  .map((k) => (
                    <li key={k.id}>
                      <span>{k.ten}</span>
                      <span className="muted">{fmt.num(k.video)} video</span>
                      <strong>{fmt.num(k.view)}</strong>
                    </li>
                  ))}
              </ul>
            </details>
          ))}
        </div>
      </div>
    </dialog>
  );
}
