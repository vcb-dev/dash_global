const path = require('path');
const { PrismaClient } = require('@prisma/client');

require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

function withPgbouncerParam(url) {
  if (!url || url.includes('pgbouncer=true')) return url;
  return url + (url.includes('?') ? '&' : '?') + 'pgbouncer=true';
}

function ensurePoolUrl() {
  const poolFromEnv = String(process.env.SUPABASE_POOL_URL || '');
  if (poolFromEnv && /:6543\//.test(poolFromEnv)) {
    process.env.SUPABASE_POOL_URL = withPgbouncerParam(poolFromEnv);
    return;
  }
  const direct = process.env.SUPABASE_DB_URL;
  if (!direct) return;
  let url = /:6543\//.test(direct) ? direct : direct.replace(':5432/', ':6543/');
  process.env.SUPABASE_POOL_URL = withPgbouncerParam(url);
}

ensurePoolUrl();

let prisma;

function getPrisma() {
  if (!prisma) {
    prisma = new PrismaClient();
  }
  return prisma;
}

module.exports = { getPrisma };