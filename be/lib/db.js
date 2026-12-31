const path = require('path');
const fs = require('fs');
const { AsyncLocalStorage } = require('async_hooks');
const { getPrisma, getPrismaFallback } = require('./prisma-client');

function loadEnv() {
  const candidates = [
    path.join(__dirname, '..', '.env'),
    path.join(__dirname, '..', '..', '.env'),
  ];
  const env = { ...process.env };
  for (const p of candidates) {
    if (!fs.existsSync(p)) continue;
    fs.readFileSync(p, 'utf8').split(/\r?\n/).forEach((l) => {
      const m = l.match(/^\s*([^#=]+)=(.*)$/);
      if (m && env[m[1].trim()] === undefined) env[m[1].trim()] = m[2].trim();
    });
  }
  return env;
}

const ENV = loadEnv();

/** Dấu vân tay code tính số (be/lib/*.js). Gắn vào khóa cache: đổi công thức → cache cũ tự hết hiệu lực. */
const CODE_REV = (() => {
  try {
    const h = require('crypto').createHash('sha1');
    for (const f of fs.readdirSync(__dirname).filter((x) => x.endsWith('.js')).sort()) {
      h.update(f).update(fs.readFileSync(path.join(__dirname, f)));
    }
    return h.digest('hex').slice(0, 10);
  } catch {
    return '0';
  }
})();
const DEFAULT_SCHEMA = ENV.DB_SCHEMA || 'global';
const ALLOWED_SCHEMAS = new Set(
  String(ENV.ALLOWED_SCHEMAS || 'global,vietnam').split(',').map((s) => s.trim()).filter(Boolean)
);
/**
 * Thị trường Đồ da (schema do_da) cùng nguồn Sapo, cùng cách tính với Việt Nam: currentSchema() trả 'vietnam' để dùng chung
 * mọi nhánh tính, còn câu SQL được đổi «vietnam.» → «do_da.» ngay trước khi chạy. Cần biết đúng thị trường thì gọi currentProject().
 */
const DO_DA = 'do_da';
ALLOWED_SCHEMAS.add(DO_DA);
const donDoi = require('./donDoi');
const donDoiGlobal = require('./donDoiGlobal');
const tepDuLieu = require('./tepDuLieu');
const tinhSan = require('./tinhSan');
const reqCtx = new AsyncLocalStorage();

function currentProject() {
  const s = reqCtx.getStore() && reqCtx.getStore().schema;
  return s && ALLOWED_SCHEMAS.has(s) ? s : DEFAULT_SCHEMA;
}
function currentSchema() {
  const p = currentProject();
  return p === DO_DA ? 'vietnam' : p;
}
function runWithSchema(schema, fn) {
  const s = ALLOWED_SCHEMAS.has(schema) ? schema : DEFAULT_SCHEMA;
  return reqCtx.run({ schema: s }, fn);
}
const SCHEMA = DEFAULT_SCHEMA;
const fq = (t) => `"${currentSchema()}"."${t}"`;

function derivePoolUrl(direct) {
  if (!direct) return '';
  let url = /:6543\//.test(direct) ? direct : direct.replace(':5432/', ':6543/');
  if (!url.includes('pgbouncer=true')) {
    url += url.includes('?') ? '&' : '?';
    url += 'pgbouncer=true';
  }
  return url;
}

const poolFromEnv = String(ENV.SUPABASE_POOL_URL || '');
const POOL_URL =
  poolFromEnv && /:6543\//.test(poolFromEnv) ? poolFromEnv : derivePoolUrl(ENV.SUPABASE_DB_URL);

if (POOL_URL) process.env.SUPABASE_POOL_URL = POOL_URL;
if (!process.env.SUPABASE_DB_URL && ENV.SUPABASE_DB_URL) {
  process.env.SUPABASE_DB_URL = ENV.SUPABASE_DB_URL;
}

const prisma = getPrisma();

/**
 * Driver truy vấn: mặc định `pg` (node-postgres). Prisma $queryRawUnsafe qua pgbouncer tốn thêm ~300ms
 * mỗi câu (đo: SELECT 1 = 359ms vs pg 45ms) — trang 25 câu như Overview chậm vài giây chỉ vì phí này.
 * DB_DRIVER=prisma để quay về cách cũ. Kiểu trả về chỉnh giống Prisma (date/timestamp → Date UTC, int8 → BigInt)
 * để JSON đầu ra không đổi.
 */
const DB_DRIVER = String(ENV.DB_DRIVER || 'pg').toLowerCase() === 'prisma' ? 'prisma' : 'pg';
const pgTypes = require('pg').types;
const { Decimal: PrismaDecimal } = require('@prisma/client').Prisma;
const PRISMA_LIKE_PARSERS = {
  20: (s) => BigInt(s),
  1700: (s) => new PrismaDecimal(s),
  1082: (s) => new Date(`${s}T00:00:00.000Z`),
  1114: (s) => new Date(`${s.replace(' ', 'T')}Z`),
};
const prismaLikeTypes = {
  getTypeParser: (oid, format) => PRISMA_LIKE_PARSERS[oid] || pgTypes.getTypeParser(oid, format),
};

function pgUrl(url) {
  if (!url) return '';
  const u = new URL(url);
  for (const k of ['pgbouncer', 'connection_limit', 'pool_timeout', 'schema', 'sslmode']) u.searchParams.delete(k);
  return u.toString();
}

let pgPool = null;
function getPgPool() {
  if (pgPool) return pgPool;
  const { Pool } = require('pg');
  pgPool = new Pool({
    connectionString: pgUrl(POOL_URL || ENV.SUPABASE_DB_URL),
    ssl: { rejectUnauthorized: false },
    max: Math.max(2, Number(ENV.DB_MAX_CONCURRENT || 12)),
    idleTimeoutMillis: 120_000,
    connectionTimeoutMillis: 15_000,
    keepAlive: true,
    types: prismaLikeTypes,
  });
  // Lỗi trên kết nối rảnh (DB/pooler cắt) không được làm sập tiến trình.
  pgPool.on('error', (e) => console.warn('[db] pg pool idle error:', e.message));
  // pg-pool gỡ listener 'error' khi kết nối đang được dùng → rớt mạng giữa truy vấn phát 'error' không ai nghe
  // → Node tắt cả BE. Gắn listener cố định cho mọi kết nối; truy vấn đang chạy vẫn nhận lỗi và được thử lại.
  pgPool.on('connect', (client) => {
    client.on('error', (e) => console.warn('[db] pg connection error:', e.message));
  });
  return pgPool;
}

/** pg gửi tham số không kiểu; vài câu cần Prisma suy kiểu — lỗi kiểu thì chạy lại câu đó bằng Prisma. */
const PG_TYPE_ERR = new Set(['42P18', '42804', '42883', '42725', '08P01']);

/** Prisma bỏ qua tham số thừa / không dùng; Postgres thì không. Giữ đúng các $n có dùng, đánh số lại liền mạch. */
function compactParams(sql, params) {
  const used = [...new Set([...sql.matchAll(/\$(\d+)(?!\d)/g)].map((m) => Number(m[1])))].sort((a, b) => a - b);
  if (used.length === params.length && used.every((n, i) => n === i + 1)) return { sql, params };
  const map = new Map(used.map((n, i) => [n, i + 1]));
  return {
    sql: sql.replace(/\$(\d+)(?!\d)/g, (_, n) => `$${map.get(Number(n))}`),
    params: used.map((n) => params[n - 1]),
  };
}

/**
 * Pooler Supabase ép extra_float_digits=0 (15 chữ số) — Prisma đọc float nhị phân đủ 17 chữ số.
 * SET LOCAL trong transaction ngắn để số trả về khớp Prisma tuyệt đối.
 */
// Câu đã ghép quy tắc đơn đổi / trả (donDoi.js): database hay ước thiếu số đơn rồi so từng cặp dòng trong bộ nhớ, rất chậm.
const RE_CAU_DON_DOI = /^WITH (dd_|tra_)/;
// Câu có ghép hàng trả: ghép kiểu merge phải sắp xếp lại cả 200 nghìn dòng hàng ra ổ đĩa.
const RE_CAU_HANG_TRA = /\btra_don_ AS MATERIALIZED/;

async function pgQuery(sql, params) {
  const c = await getPgPool().connect();
  let broken = false;
  let daTra = false;
  try {
    await c.query(`BEGIN READ ONLY; SET LOCAL extra_float_digits = 3; SET LOCAL work_mem = '16MB'${RE_CAU_DON_DOI.test(sql) ? '; SET LOCAL enable_material = off' : ''}${RE_CAU_HANG_TRA.test(sql) ? '; SET LOCAL enable_mergejoin = off' : ''}`);
    const r = await c.query(sql, params);
    // Chỉ đọc: có kết quả là trả luôn, COMMIT chạy nốt phía sau (bớt một lượt đi về mỗi câu).
    daTra = true;
    c.query('COMMIT').then(() => c.release(), () => c.release(true));
    return r.rows;
  } catch (e) {
    try {
      await c.query('ROLLBACK');
    } catch {
      broken = true;
    }
    throw e;
  } finally {
    if (!daTra) c.release(broken);
  }
}

/** Ghi bảng riêng của web (thông báo). dbQuery luôn chạy READ ONLY nên tách riêng; tên bảng trong câu phải ghi đủ schema. */
async function dbWrite(sql, params) {
  const c = await getPgPool().connect();
  let broken = false;
  try {
    await c.query('BEGIN READ WRITE');
    const r = await c.query(sql, params);
    await c.query('COMMIT');
    return { rows: r.rows };
  } catch (e) {
    await c.query('ROLLBACK').catch(() => { broken = true; });
    throw e;
  } finally {
    c.release(broken);
  }
}

async function runQuery(sql, params) {
  if (DB_DRIVER === 'pg') {
    try {
      const q = compactParams(sql, params || []);
      return await pgQuery(q.sql, q.params);
    } catch (e) {
      if (!PG_TYPE_ERR.has(e?.code)) throw e;
      console.warn('[db] pg type error → prisma:', e.code, e.message);
    }
  }
  return prisma.$queryRawUnsafe(sql, ...(params || []));
}

const TRANSIENT_CODES = new Set(['P1001', 'P1002', 'P1017', 'P2024', '57P01', '57P03', '08000', '08001', '08003', '08006', '53300']);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DB_MAX_CONCURRENT = Math.max(2, Number(ENV.DB_MAX_CONCURRENT || 12));
let dbActive = 0;
const dbWaitQueue = [];

function withDbSlot(fn) {
  if (dbActive < DB_MAX_CONCURRENT) {
    dbActive += 1;
    return Promise.resolve().then(fn).finally(() => {
      dbActive -= 1;
      const next = dbWaitQueue.shift();
      if (next) next();
    });
  }
  return new Promise((resolve, reject) => {
    dbWaitQueue.push(() => {
      dbActive += 1;
      Promise.resolve().then(fn).finally(() => {
        dbActive -= 1;
        const next = dbWaitQueue.shift();
        if (next) next();
      }).then(resolve, reject);
    });
  });
}

function isTransientDbErr(e) {
  if (TRANSIENT_CODES.has(e?.code)) return true;
  const msg = String(e?.message || '');
  return /ECHECKOUTTIMEOUT|ECONNRESET|ETIMEDOUT|EPIPE|authentication did not complete|Can't reach database|connection pool|terminat(ed|ing) connection|Connection (reset|terminated)|timeout exceeded when trying to connect/i.test(msg);
}

/** Doanh thu VN: bỏ phí ship, đơn đổi hàng chỉ tính phần khách trả thêm, đơn đã trả hết hàng là đơn hoàn — đặt ở đây để mọi trang dùng chung. */
async function dbQuery(cauGoc, params) {
  const sql = await tinhSan.thay(cauGoc, params, async (s) => (await dbQueryGoc(s)).rows, currentProject());
  await tepDuLieu.capNhat(async (s, p) => (await dbQueryGoc(s, p)).rows);
  if (donDoiGlobal.canApDung(sql)) {
    const g = await donDoiGlobal.lay(async (s, p) => (await dbQueryGoc(s, p)).rows);
    return dbQueryGoc(donDoiGlobal.thayBang(sql, g), params);
  }
  if (!donDoi.canApDung(sql)) return dbQueryGoc(sql, params);
  const kq = await donDoi.layDonDoi(async (s, p) => (await dbQueryGoc(s, p)).rows, currentProject());
  const kh = kq.theoNgay(donDoi.khoangNgay(sql, params));
  return dbQueryGoc(donDoi.thayBang(sql, kq, kh), params);
}

async function dbQueryGoc(cau, params) {
  const sql = currentProject() === DO_DA ? cau.replace(/(?:"vietnam"|\bvietnam)\./g, '"do_da".') : cau;
  return withDbSlot(async () => {
    let lastErr;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const rows = await runQuery(sql, params);
        return { rows };
      } catch (e) {
        lastErr = e;
        if (!isTransientDbErr(e)) break;
        await sleep(250 * attempt + Math.floor(Math.random() * 150));
      }
    }
    // final fallback: session pooler on 5432
    const fb = getPrismaFallback && getPrismaFallback();
    if (fb && isTransientDbErr(lastErr)) {
      try {
        const rows = await fb.$queryRawUnsafe(sql, ...(params || []));
        console.warn('[db] used 5432 session-pool fallback');
        return { rows };
      } catch (e) {
        lastErr = e;
      }
    }
    throw lastErr;
  });
}

async function withDb(fn) {
  const client = {
    query: (sql, params) => dbQuery(sql, params),
  };
  return fn(client);
}

const SYNC_RANGE_MIN_BY_SCHEMA = { global: '2026-09-01', vietnam: '2026-05-01', do_da: '2026-05-01' };
const SYNC_RANGE_MIN = SYNC_RANGE_MIN_BY_SCHEMA.global;
function syncRangeMin() {
  const s = currentProject();
  return SYNC_RANGE_MIN_BY_SCHEMA[s] || SYNC_RANGE_MIN;
}

function parseRange(q) {
  const MIN = syncRangeMin();
  let from = q.from || MIN;
  if (from < MIN) from = MIN;
  const to = q.to || new Date().toISOString().slice(0, 10);
  return { from, to };
}

function khoFilter(q, alias = 'f') {
  if (!q.kho || q.kho === 'All') return { sql: '', params: [] };
  return { sql: ` AND ${alias}.kho = $K`, params: [q.kho], key: 'kho' };
}

function dbActiveLevel() {
  return dbActive;
}

module.exports = {
  ENV,
  CODE_REV,
  SCHEMA,
  DEFAULT_SCHEMA,
  ALLOWED_SCHEMAS,
  fq,
  currentSchema,
  currentProject,
  runWithSchema,
  prisma,
  dbQuery,
  dbWrite,
  withDb,
  dbActiveLevel,
  DB_DRIVER,
  parseRange,
  khoFilter,
  SYNC_RANGE_MIN,
  SYNC_RANGE_MIN_BY_SCHEMA,
  syncRangeMin,
};