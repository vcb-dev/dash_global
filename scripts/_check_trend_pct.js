const fs = require('fs');
const path = require('path');
const { Client } = require(path.join(__dirname, '..', 'be', 'node_modules', 'pg'));

function loadEnv(p) {
  const e = { ...process.env };
  if (!fs.existsSync(p)) return e;
  fs.readFileSync(p, 'utf8')
    .split(/\r?\n/)
    .forEach((l) => {
      const m = l.match(/^\s*([^#=]+)=(.*)$/);
      if (m && e[m[1].trim()] === undefined) e[m[1].trim()] = m[2].trim();
    });
  return e;
}

const ENV = {
  ...loadEnv(path.join(__dirname, '..', 'be', '.env')),
};

function pctDelta(cur, prior) {
  const a = Number(cur) || 0;
  const b = Number(prior) || 0;
  if (!b) return a ? null : 0;
  return (a - b) / b;
}

(async () => {
  const from = '2026-11-01';
  const to = '2026-11-26';
  const periodDays =
    Math.round(
      (new Date(`${to}T12:00:00+07:00`) - new Date(`${from}T12:00:00+07:00`)) / 86400000
    ) + 1;
  const prevTo = new Date(`${from}T12:00:00+07:00`);
  prevTo.setDate(prevTo.getDate() - 1);
  const prevFrom = new Date(prevTo);
  prevFrom.setDate(prevFrom.getDate() - (periodDays - 1));
  const ymd = (d) => d.toLocaleString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' }).slice(0, 10);
  const pFrom = ymd(prevFrom);
  const pTo = ymd(prevTo);
  console.log({ from, to, periodDays, prior: `${pFrom}..${pTo}` });

  const c = new Client({
    connectionString: ENV.SUPABASE_DB_URL,
    ssl: { rejectUnauthorized: false },
  });
  await c.connect();

  const q = async (a, b, kho) => {
    const r = await c.query(
      `
      SELECT
        coalesce(sum(f.so_luong) FILTER (
          WHERE coalesce(d.phan_khuc,'') <> 'Dịch vụ/Đặt hàng'
            AND coalesce(d.loai_tru_doanh_thu,false)=false
            AND upper(coalesce(d.spu_key,'')) NOT IN ('C500391')
            AND coalesce(d.ten_san_pham,'') !~* 'b[oộ][[:space:]]*đo[[:space:]]*ni|bo[[:space:]]*do[[:space:]]*ni'
        ),0)::float AS sl,
        coalesce(sum(f.order_revenue_vnd) FILTER (WHERE d.phan_khuc = 'Mã trung gian'),0)::float AS dt_tg
      FROM global.fact_doanh_thu_moi_nhat f
      LEFT JOIN global.dim_spu d ON d.spu_key = f.spu_key
      WHERE f.ngay BETWEEN $1::date AND $2::date
        AND f.kho = $3`,
      [a, b, kho]
    );
    return r.rows[0];
  };

  for (const kho of ['KHO NHẬT BẢN', 'KHO THÁI LAN']) {
    const cur = await q(from, to, kho);
    const prior = await q(pFrom, pTo, kho);
    console.log(kho, {
      cur_sl: cur.sl,
      prior_sl: prior.sl,
      pct_sl: pctDelta(cur.sl, prior.sl),
      pct_sl_ui: `${((pctDelta(cur.sl, prior.sl) || 0) * 100).toFixed(1)}%`,
      cur_tg: Math.round(cur.dt_tg),
      prior_tg: Math.round(prior.dt_tg),
      pct_tg: pctDelta(cur.dt_tg, prior.dt_tg),
      pct_tg_ui: `${((pctDelta(cur.dt_tg, prior.dt_tg) || 0) * 100).toFixed(1)}%`,
    });
  }

  // daily TG nhật để giải thích spark
  const daily = await c.query(
    `
    SELECT f.ngay::text AS ngay,
      coalesce(sum(f.order_revenue_vnd) FILTER (WHERE d.phan_khuc = 'Mã trung gian'),0)::float AS dt_tg,
      coalesce(sum(f.so_luong) FILTER (
        WHERE coalesce(d.phan_khuc,'') <> 'Dịch vụ/Đặt hàng'
          AND coalesce(d.loai_tru_doanh_thu,false)=false
          AND upper(coalesce(d.spu_key,'')) NOT IN ('C500391')
      ),0)::float AS sl
    FROM global.fact_doanh_thu_moi_nhat f
    LEFT JOIN global.dim_spu d ON d.spu_key = f.spu_key
    WHERE f.kho = 'KHO NHẬT BẢN'
      AND f.ngay BETWEEN $1::date AND $2::date
    GROUP BY f.ngay ORDER BY f.ngay`,
    [pFrom, to]
  );
  console.log('daily JP sl/tg sample', daily.rows.filter((r) => r.dt_tg > 0 || r.sl > 50).slice(0, 20));
  console.log('prior TG days >0', daily.rows.filter((r) => r.ngay <= pTo && r.dt_tg > 0));
  console.log('cur TG days >0', daily.rows.filter((r) => r.ngay >= from && r.dt_tg > 0));
  await c.end();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
