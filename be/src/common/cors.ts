import { ENV } from '../../lib/db';

const FE_ORIGINS = String(ENV.FE_ORIGIN || 'http://localhost:5173')
  .split(',')
  .map((s) => s.trim().replace(/\/$/, ''))
  .filter(Boolean);

export const FE_ORIGIN = FE_ORIGINS[0];

export function allowOrigin(origin?: string): string {
  if (!origin) return FE_ORIGIN;
  if (FE_ORIGINS.includes(origin)) return origin;
  if (origin === 'http://localhost:5173' || origin === 'http://127.0.0.1:5173') return origin;
  try {
    const host = new URL(origin).hostname;
    if (host.endsWith('.vercel.app')) return origin;
  } catch {
    /* ignore */
  }
  return FE_ORIGIN;
}

export function corsOriginDelegate(
  origin: string | undefined,
  callback: (err: Error | null, allow?: boolean | string) => void,
) {
  callback(null, allowOrigin(origin));
}