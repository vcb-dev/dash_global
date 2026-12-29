/**
 * Đẩy tồn xấu theo đơn vị kinh doanh: gắn vào từng mã của danh sách tồn xấu team nào đã bán, team nào đã đăng video.
 *
 * - Bán: cùng quy tắc «SL đẩy» của trang (sau ngày chốt đến cuối kỳ, bỏ xuất hủy và đơn 0đ) nên tổng các team bằng tổng trang.
 *   VN chia theo page / kênh của đơn (donVi.js); Global chia theo kho: Thái = ĐVKD 9, Nhật = ĐVKD 10, Mỹ = Team Mỹ.
 * - Video: chỉ video đăng sau ngày chốt đến cuối kỳ. Global: mỗi kho chỉ nhận video của team giữ kho đó.
 * - Phần này lỗi thì trang vẫn hiện như cũ.
 */
const { dbQuery, currentSchema } = require('./db');
const queries = require('./queries');
const { loadTraffic } = require('./traffic');
const { chuanHoaTraffic, themKenh } = require('./maTraffic');
const { teamCuaKenhVn } = require('./dvkd');
const { DON_VI, TEN, teamCuaKenh } = require('./dvkdGlobal');
const { DON_VI_VN, DV_THAI, DV_NHAT, DV_MY, dvDon } = require('./donVi');

const CHUA_RO = 'Chưa rõ đơn vị';
const congNgay = (ymd, n) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const dvKho = (kho) => (/^KHO NHẬT BẢN/.test(kho || '') ? DV_NHAT : /^KHO THÁI LAN/.test(kho || '') ? DV_THAI : kho === 'KHO MỸ' ? DV_MY : CHUA_RO);

/** VN: { spu → { đơn vị → { sl, dt, don } } }, cùng điều kiện với ban_sau / don_sau trong dayTonXau. */
async function banTheoTeamVn(spus, snap, asOf, kho) {
  const p = [snap, asOf, spus];
  const locKho = kho && kho !== 'All' ? ` AND l.name = ${queries.sqlGiaTriKho(`$${p.push(kho)}`, kho)}` : '';
  const r = await dbQuery(
    `SELECT ol.spu, coalesce(o.tags,'') AS tags, coalesce(o.channel_key,'') AS kenh,
            sum(ol.quantity)::float AS sl,
            sum(ol.line_amount * (1 - coalesce(dd.ty_le,0)))::float AS dt
     FROM vietnam.fact_order_line ol
     JOIN vietnam.fact_order o ON o.order_key = ol.order_key
     LEFT JOIN vietnam.don_doi_tam dd ON dd.k = o.order_key::text -- đơn đổi hàng: xem donDoi.js
     LEFT JOIN vietnam.dim_location l ON l.location_key = ol.location_key
     WHERE o.cancelled_at IS NULL
       AND ol.date_key > $1::date AND ol.date_key <= $2::date
       AND ol.spu = ANY($3::text[])
       AND NOT EXISTS (SELECT 1 FROM vietnam.kho_loai_tru x WHERE x.kho = l.name)
       AND ${queries.SQL_BAN_THAT_VN}${locKho}
     GROUP BY ol.spu, o.order_key, o.tags, o.channel_key`,
    p
  );
  const m = new Map();
  for (const x of r.rows) {
    const { dv: ds } = dvDon(x.tags.split(',').map((t) => t.trim()).filter(Boolean), x.kenh);
    const dv = ds.length === 1 ? ds[0] : CHUA_RO;
    if (!m.has(x.spu)) m.set(x.spu, new Map());
    const theoDv = m.get(x.spu);
    const o = theoDv.get(dv) || { dv, sl: 0, dt: 0, don: 0 };
    o.sl += x.sl;
    o.dt += x.dt;
    o.don += 1;
    theoDv.set(dv, o);
  }
  return m;
}

/** { spu → { đơn vị → { video, view, kenh } } }, chỉ các mã trong danh sách. */
function videoTheoTeam(t, spus, laVn) {
  const can = new Set(spus);
  const m = new Map();
  for (const s of t.data || []) {
    const spu = String(s.spu || '').trim().toUpperCase();
    if (!can.has(spu)) continue;
    for (const c of s.channels || []) {
      const { dv, bo } = (laVn ? teamCuaKenhVn : teamCuaKenh)(c.channel_id, c.channel);
      if (bo) continue;
      const ten = dv || CHUA_RO;
      if (!m.has(spu)) m.set(spu, new Map());
      const theoDv = m.get(spu);
      const o = theoDv.get(ten) || { dv: ten, video: 0, view: 0, kenh: [] };
      o.video += Number(c.videos) || 0;
      o.view += Number(c.views) || 0;
      themKenh(o.kenh, c);
      theoDv.set(ten, o);
    }
  }
  return m;
}

async function dayTonXauTeam(q = {}) {
  const r = await queries.dayTonXau(q);
  if (!r?.snap || !r.asOf || !r.rows) return r;
  try {
    const laVn = currentSchema() === 'vietnam';
    const spus = [...new Set(r.rows.map((x) => x.spu_key))];
    const [ban, traffic] = await Promise.all([
      laVn && spus.length ? banTheoTeamVn(spus, r.snap, r.asOf, q.kho) : new Map(),
      loadTraffic(congNgay(r.snap, 1), r.asOf).then(chuanHoaTraffic).then((x) => x.traffic),
    ]);
    const video = videoTheoTeam(traffic, spus, laVn);
    const rows = r.rows.map((x) => {
      const dv = laVn ? null : dvKho(x.kho);
      const coBan = Number(x.sl_ban_sau_chot) || Number(x.don_chot);
      let teamBan = [];
      if (laVn) teamBan = [...(ban.get(x.spu_key)?.values() || [])].sort((a, b) => b.sl - a.sl);
      else if (coBan) {
        teamBan = [{ dv, sl: Number(x.sl_ban_sau_chot) || 0, dt: Number(x.dt_sau_chot) || 0, don: Number(x.don_chot) || 0 }];
      }
      return {
        ...x,
        team_ban: teamBan,
        team_video: traffic.ok
          ? [...(video.get(x.spu_key)?.values() || [])].filter((v) => laVn || v.dv === dv).sort((a, b) => b.view - a.view)
          : null,
      };
    });
    return {
      ...r,
      rows,
      team: {
        don_vi: laVn ? DON_VI_VN.map(({ dv, ten }) => ({ dv, ten })) : DON_VI.map((dv) => ({ dv, ten: TEN[dv] })),
        traffic_ok: !!traffic.ok,
        traffic_loi: traffic.ok ? null : traffic.loi,
        tu: congNgay(r.snap, 1),
        den: r.asOf,
      },
    };
  } catch (e) {
    console.error('[day-ton-xau-team]', e.message || e);
    return r;
  }
}

module.exports = { dayTonXauTeam };
