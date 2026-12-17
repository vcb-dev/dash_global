const path = require('path');
const { PrismaClient } = require('@prisma/client');

require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

function withParam(url, k, v) {
  if (!url || new RegExp(`[?&]${k}=`).test(url)) return url;
  return url + (url.includes('?') ? '&' : '?') + `${k}=${v}`;
}

function withPgbouncerParam(url) {
  let u = withParam(url, 'pgbouncer', 'true');
  u = withParam(u, 'connection_limit', '12');
  u = withParam(u, 'pool_timeout', '30');
  return u;
}

function ensurePoolUrl() {
  const poolFromEnv = String(process.env.SUPABASE_POOL_URL || '');
  if (poolFromEnv) {
    process.env.SUPABASE_POOL_URL = withPgbouncerParam(poolFromEnv);
    return;
  }
  const direct = process.env.SUPABASE_DB_URL;
  if (!direct) return;
  let url = /:6543\//.test(direct) ? direct : direct.replace(':5432/', ':6543/');
  process.env.SUPABASE_POOL_URL = withPgbouncerParam(url);
}

ensurePoolUrl();

function sessionUrl() {
  // port-5432 fallback (session pooler) — giới hạn 2 conn để không đụng EMAXCONNSESSION (limit 15 chung).
  const src = process.env.SUPABASE_POOL_URL || process.env.SUPABASE_DB_URL || '';
  if (!src) return '';
  let u = src.replace(':6543/', ':5432/');
  u = u.replace(/[?&]pgbouncer=true/, '').replace(/([?&])connection_limit=\d+/, '$1connection_limit=2');
  u = withParam(u, 'connection_limit', '2');
  u = withParam(u, 'pool_timeout', '20');
  return u.replace(/\?&/, '?');
}

let prisma;
let prismaFallback;

function getPrisma() {
  if (!prisma) prisma = new PrismaClient();
  return prisma;
}

function getPrismaFallback() {
  const url = sessionUrl();
  if (!url) return null;
  if (!prismaFallback) {
    prismaFallback = new PrismaClient({ datasources: { db: { url } } });
  }
  return prismaFallback;
}

module.exports = { getPrisma, getPrismaFallback };