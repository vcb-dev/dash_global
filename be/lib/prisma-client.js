const path = require('path');
const { PrismaClient } = require('@prisma/client');

require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

function withPgbouncerParam(url) {
  if (!url || url.includes('pgbouncer=true')) return url;
  return url + (url.includes('?') ? '&' : '?') + 'pgbouncer=true';
}

function ensurePoolUrl() {
  const poolFromEnv = String(process.env.SUPABASE_POOL_URL || '');
  if (poolFromEnv) {
    // respect explicit pool URL on any port (5432 session or 6543 txn)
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
  // port-5432 fallback (session pooler) using the same credentials
  const src = process.env.SUPABASE_POOL_URL || process.env.SUPABASE_DB_URL || '';
  if (!src) return '';
  let u = src.replace(':6543/', ':5432/');
  // session pooler does NOT want pgbouncer=true
  u = u.replace(/[?&]pgbouncer=true/, '');
  return u;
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