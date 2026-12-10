const fs = require('fs');
const { Client } = require('pg');

function loadEnv() {
  const env = { ...process.env };
  for (const p of ['.env', '../.env']) {
    try {
      fs.readFileSync(p, 'utf8')
        .split(/\r?\n/)
        .forEach((l) => {
          const m = l.match(/^\s*([^#=]+)=(.*)$/);
          if (m && env[m[1].trim()] === undefined) env[m[1].trim()] = m[2].trim();
        });
    } catch (_) {}
  }
  return env;
}

function ty(v) {
  return `${(Number(v) / 1e9).toFixed(3)} tỷ (${Math.round(Number(v)).toLocaleString('vi-VN')})`;
}

const FROM = '2026-11-01';
const TO = '2026-11-30';

(async () => {
  const env = loadEnv();
  const pwd = env.SAPO_DW_PASSWORD || env.SUPABASE_SAPO_PASSWORD || (env.SUPABASE_DB_URL || '').match(/:([^@]+)@/)?.[1];
  if (!pwd) throw new Error('No password');

  const urls = [
    env.SAPO_DW_URL,
    `postgresql://postgres.gqcrgenvhyiwwslqgfki:${encodeURIComponent(pwd)}@aws-0-ap-northeast-2.pooler.supabase.com:5432/postgres`,
  ].filter(Boolean);

  let c;
  let used;
  for (const url of urls) {
    const trial = new Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
    try {
      await trial.connect();
      c = trial;
      used = url.replace(/:([^:@]+)@/, ':***@');
      break;
    } catch (e) {
      console.log('connect fail', url.replace(/:([^:@]+)@/, ':***@'), e.message);
    }
  }
  if (!c) {
    console.log('\nKhông kết nối được northeast-2. Cần mật khẩu DB project sapo (postgres.gqcrgenvhyiwwslqgfki), khác .env Dash.');
    process.exit(2);
  }
  console.log('Connected:', used);

  const schemas = await c.query(
    `SELECT schema_name FROM information_schema.schemata WHERE schema_name IN ('public','vietnam') ORDER BY 1`
  );
  console.log('schemas', schemas.rows.map((r) => r.schema_name));

  const tabs = await c.query(
    `SELECT table_name, table_type FROM information_schema.tables
     WHERE table_schema='public' AND (
       table_name ILIKE '%doanh%' OR table_name ILIKE 'bi_%' OR table_name ILIKE 'mv_%' OR table_name = 'doanh_thu'
     ) ORDER BY 1`
  );
  console.log('\npublic objects', tabs.rows);

  const ky = await c.query(
    `SELECT ky_bao_cao, count(*)::int n FROM public.doanh_thu GROUP BY 1 ORDER BY 1 DESC LIMIT 15`
  );
  console.log('\nky_bao_cao doanh_thu', ky.rows);

  const num = (col) =>
    `coalesce(sum(NULLIF(REPLACE(${col}, ',', ''), '')::numeric),0)::float`;

  const [raw] = (
    await c.query(
      `
      SELECT count(*)::int AS rows,
             ${num('"Tổng doanh thu"')} AS tong_dt,
             ${num('"Doanh thu thuần"')} AS dt_thuan,
             ${num('"Tiền hàng"')} AS tien_hang
      FROM public.doanh_thu
      WHERE ky_bao_cao BETWEEN $1::date AND $2::date
    `,
      [FROM, TO]
    )
  ).rows;

  console.log(`\npublic.doanh_thu ky_bao_cao IN ${FROM}..${TO}:`, {
    rows: raw.rows,
    tong_dt: ty(raw.tong_dt),
    dt_thuan: ty(raw.dt_thuan),
  });

  const hasBi = tabs.rows.some((r) => r.table_name === 'bi_doanh_thu_ky');
  if (hasBi) {
    const [bi] = (
      await c.query(`
      SELECT count(*)::int AS rows,
             coalesce(sum("Tổng doanh thu"),0)::float AS tong,
             coalesce(sum("Doanh thu thuần"),0)::float AS thuan
      FROM public.bi_doanh_thu_ky
      WHERE "Kỳ báo cáo" BETWEEN $1::date AND $2::date
    `, [FROM, TO])
    ).rows;
    console.log('bi_doanh_thu_ky same ky range:', { rows: bi.rows, tong: ty(bi.tong), thuan: ty(bi.thuan) });
  }

  const latestKy = await c.query(`SELECT max(ky_bao_cao)::text AS ky FROM public.doanh_thu`);
  const lk = latestKy.rows[0]?.ky;
  if (lk) {
    const [snap] = (
      await c.query(
        `
        SELECT count(*)::int AS rows,
               ${num('"Tổng doanh thu"')} AS tong_dt,
               ${num('"Doanh thu thuần"')} AS dt_thuan
        FROM public.doanh_thu WHERE ky_bao_cao = $1::date
      `,
        [lk]
      )
    ).rows;
    console.log(`\nSnapshot 1 kỳ (ky_bao_cao=${lk}) — file Sapo "30 ngày gần nhất":`, {
      rows: snap.rows,
      tong: ty(snap.tong_dt),
      thuan: ty(snap.dt_thuan),
    });
  }

  const kysNov = await c.query(
    `SELECT ky_bao_cao, count(*)::int n,
            ${num('"Tổng doanh thu"')} AS tong
     FROM public.doanh_thu
     WHERE ky_bao_cao >= '2026-11-01' AND ky_bao_cao <= '2026-11-30'
     GROUP BY 1 ORDER BY 1`
  );
  console.log('\nTừng kỳ up trong tháng 11:', kysNov.rows.map((r) => ({
    ky: r.ky_bao_cao,
    rows: r.n,
    tong: Math.round(r.tong),
  })));

  console.log('\n── So Dash (DB southeast-1 vietnam) ──');
  console.log('Dash KPI 1-30/11 ≈ 12,755 tỷ (matview cũ + gồm mã TG)');
  console.log('public Sapo thường = Tổng/Thuần theo 1 ky_bao_cao, không cộng nhiều kỳ.');

  await c.end();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});