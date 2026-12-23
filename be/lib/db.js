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
const reqCtx = new AsyncLocalStorage();

function currentSchema() {
  const s = reqCtx.getStore() && reqCtx.getStore().schema;
  return s && ALLOWED_SCHEMAS.has(s) ? s : DEFAULT_SCHEMA;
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

const TRANSIENT_CODES = new Set(['P1001', 'P1002', 'P1017', 'P2024']);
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
  return /ECHECKOUTTIMEOUT|authentication did not complete|Can't reach database|connection pool|terminat(ed|ing) connection|Connection reset/i.test(msg);
}

async function dbQuery(sql, params) {
  return withDbSlot(async () => {
    let lastErr;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const rows = await prisma.$queryRawUnsafe(sql, ...(params || []));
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

const SYNC_RANGE_MIN_BY_SCHEMA = { global: '2026-09-01', vietnam: '2026-05-01' };
const SYNC_RANGE_MIN = SYNC_RANGE_MIN_BY_SCHEMA.global;
function syncRangeMin() {
  const s = currentSchema();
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
  runWithSchema,
  prisma,
  dbQuery,
  withDb,
  dbActiveLevel,
  parseRange,
  khoFilter,
  SYNC_RANGE_MIN,
  SYNC_RANGE_MIN_BY_SCHEMA,
  syncRangeMin,
};