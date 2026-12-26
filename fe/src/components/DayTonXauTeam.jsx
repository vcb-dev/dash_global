import { memo, useCallback, useMemo, useState } from 'react';
import { fmt } from '../lib/format';
import { bar } from '../lib/charts';
import ChartCanvas from './ChartCanvas';
import DataTable from './DataTable';
import XemTeam from './XemTeam';

/** Các team thật sự bán được mã; bỏ team chỉ có dòng 0 chiếc (đơn đổi, món đã gỡ) khi có team khác bán. */
export function teamCoBan(row) {
  const ds = row.team_ban || [];
  const that = ds.filter((t) => t.sl > 0);
  return that.length ? that : ds;
}

/** Các mã tồn xấu đã có video (mỗi mã 1 dòng, bấm số team để xem từng team), và biểu đồ số lượng đẩy từng team. */
function DayTonXauTeam({ rows, team, ngay }) {
  const [sp, setSp] = useState(null);
  const ten = useMemo(() => new Map(team.don_vi.map((d) => [d.dv, d.ten ? `${d.dv} · ${d.ten}` : d.dv])), [team]);
  const tenDv = (dv) => team.don_vi.find((d) => d.dv === dv)?.ten || dv; // tên gọi như trang Đơn vị kinh doanh

  const { maVideo, tong } = useMemo(() => {
    const m = new Map();
    const t = { video: 0, view: 0 };
    for (const r of rows) {
      if (!r.team_video?.length) continue;
      // Global: một mã có thể nằm ở hai kho, gộp lại thành một dòng.
      if (!m.has(r.spu_key)) m.set(r.spu_key, { spu_key: r.spu_key, ten_san_pham: r.ten_san_pham, video: 0, view: 0, teams: [] });
      const x = m.get(r.spu_key);
      for (const v of r.team_video) {
        x.teams.push(v);
        for (const o of [x, t]) {
          o.video += v.video;
          o.view += v.view;
        }
      }
    }
    const ds = [...m.values()].sort((a, b) => b.view - a.view);
    for (const x of ds) {
      x.teams.sort((a, b) => b.view - a.view);
      x.team = x.teams.filter((v) => ten.has(v.dv)).length;
    }
    return { maVideo: ds, tong: t };
  }, [rows, ten]);

  const { teams, tongSl } = useMemo(() => {
    const m = new Map([...ten].map(([dv, t]) => [dv, { ten: t, ma: 0, sl: 0, dt: 0 }]));
    const lay = (dv) => {
      if (!m.has(dv)) m.set(dv, { ten: dv, ma: 0, sl: 0, dt: 0 });
      return m.get(dv);
    };
    for (const r of rows) {
      for (const b of r.team_ban || []) {
        lay(b.dv).sl += b.sl;
        lay(b.dv).dt += b.dt;
      }
      for (const b of teamCoBan(r)) lay(b.dv).ma += 1;
    }
    const ds = [...m.values()].sort((a, b) => b.sl - a.sl);
    return { teams: ds, tongSl: ds.reduce((s, t) => s + t.sl, 0) };
  }, [rows, ten]);

  const ve = useCallback(
    (canvas) =>
      bar(canvas, teams.map((t) => t.ten), teams.map((t) => t.sl), {
        horizontal: true,
        format: 'num',
        integer: true,
        hideXGrid: true,
        borderRadius: 4,
        maxBarThickness: 18,
        padTop: 4,
        tip: (i) => [`${fmt.num(teams[i].sl)} chiếc · ${fmt.num(teams[i].ma)} mã`, `Doanh thu ${fmt.moneyFull(teams[i].dt)}`],
      }),
    [teams]
  );

  return (
    <>
      <div className="card table-card dtx-detail">
        <div className="table-card-head dtx-detail-head">
          <div className="dtx-detail-title">
            <h2>Mã tồn xấu đã đăng video</h2>
            <span className="muted dtx-table-count">
              {team.traffic_ok
                ? `${fmt.num(maVideo.length)} mã · video đăng ${ngay}`
                : `Chưa lấy được số video${team.traffic_loi ? `: ${team.traffic_loi}` : ''}`}
            </span>
          </div>
        </div>
        <DataTable
          wrapClassName="dtx-table dtx-team"
          rows={maVideo}
          searchPlaceholder="Tìm…"
          columns={[
            { key: 'spu_key', label: 'SPU', search: true, searchValue: (r) => `${r.spu_key} ${r.ten_san_pham || ''}` },
            {
              key: 'ten_san_pham',
              label: 'Tên sản phẩm',
              className: 'dtx-ten',
              render: (r) => <span title={r.ten_san_pham || ''}>{r.ten_san_pham || '—'}</span>,
            },
            { key: 'video', label: 'Video đăng', className: 'num', sort: true, render: (r) => fmt.num(r.video) },
            {
              key: 'team',
              label: 'SL team đăng',
              className: 'num',
              sort: true,
              tip: 'Bấm vào số để xem từng team và từng kênh đã đăng.',
              render: (r) => (
                <button
                  type="button"
                  className="dvkd-team-nut"
                  title={`${r.teams.map((t) => tenDv(t.dv)).join(', ')} — bấm để xem video theo team`}
                  onClick={() => setSp(r)}
                >
                  {r.team ? fmt.num(r.team) : 'Chưa rõ'}
                </button>
              ),
            },
            { key: 'view', label: 'View', className: 'num', sort: true, render: (r) => fmt.num(r.view) },
          ]}
          footer={[
            { colSpan: 2, content: `Tổng (${fmt.num(maVideo.length)} mã)` },
            { className: 'num', content: fmt.num(tong.video) },
            { content: '' },
            { className: 'num', content: fmt.num(tong.view) },
          ]}
        />
      </div>
      <div className="card table-card dtx-detail">
        <div className="table-card-head dtx-detail-head">
          <div className="dtx-detail-title">
            <h2>Số lượng tồn xấu đẩy được theo team</h2>
            <span className="muted dtx-table-count">{fmt.num(tongSl)} chiếc · từ {ngay}</span>
          </div>
        </div>
        <ChartCanvas draw={ve} className="dtx-chart" style={{ height: 34 + teams.length * 28 }} />
      </div>
      <XemTeam sp={sp} tenDv={tenDv} onDong={() => setSp(null)} />
    </>
  );
}

export default memo(DayTonXauTeam);
