import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { CODE_REV, ENV } from '../../lib/db';

const API_CACHE_TTL = 600_000;
const FILTERS_CACHE_TTL = 900_000;
const MAX_STALE = 1_800_000;
const MAX_ENTRIES = 200;

const HEAVY_PATHS = new Set([
  '/api/overview',
  '/api/pheu-doanh-thu',
  '/api/ton-kho',
  '/api/day-ton-xau',
  '/api/san-pham',
  '/api/phan-tich-dt',
]);

const KEY_FIELDS = [
  'from', 'to', 'kho', 'phan_khuc', 'phan_nhom', 'ma_cu_moi', 'spu', 'ngay_snapshot',
  'trang_thai_day', 'flag_eta', 'trang_thai', 'tuoi_cho', 'lead_bucket', 'cau_noi',
  'pheu_buoc', 'do_theo', 'bucket', 'key', 'kh_key',
];
const FILTERS_KEY_FIELDS = ['ma_cu_moi', 'kho', 'phan_khuc'];

class ApiDeadline extends Error {
  constructor() {
    super('API_DEADLINE');
    this.name = 'ApiDeadline';
  }
}

@Injectable()
export class ApiCacheService {
  private readonly store = new Map<string, { at: number; value: unknown }>();
  private readonly inflight = new Map<string, Promise<unknown>>();
  private readonly diskDir = path.join(process.cwd(), '.cache', 'api');

  private cacheTtl(pathname: string) {
    if (pathname === '/api/filters') return FILTERS_CACHE_TTL;
    return API_CACHE_TTL;
  }

  private maxStale(pathname: string) {
    if (HEAVY_PATHS.has(pathname)) {
      const n = Number(ENV.HEAVY_MAX_STALE_MS || 86_400_000);
      return Number.isFinite(n) && n > 0 ? n : 86_400_000;
    }
    return MAX_STALE;
  }

  private deadlineMs(pathname: string) {
    if (!HEAVY_PATHS.has(pathname)) return 0;
    const n = Number(ENV.API_DEADLINE_MS || 52_000);
    return Math.max(20_000, Math.min(55_000, Number.isFinite(n) ? n : 52_000));
  }

  private apiCacheKey(pathname: string, query: Record<string, string>) {
    const fields = pathname === '/api/filters' ? FILTERS_KEY_FIELDS : KEY_FIELDS;
    const values = fields.map((f) => (query[f] && query[f] !== 'All' ? query[f] : ''));
    return [pathname, query.__project || '', ...values, CODE_REV].join('|');
  }

  private findNewestStale(pathname: string, project: string, maxAge: number): unknown | null {
    const prefix = `${pathname}|${project || ''}|`;
    let best: { at: number; value: unknown } | null = null;
    for (const [k, v] of this.store) {
      if (!k.startsWith(prefix)) continue;
      const age = Date.now() - v.at;
      if (age > maxAge) continue;
      if (!best || v.at > best.at) best = { at: v.at, value: v.value };
    }
    return best?.value ?? null;
  }

  private diskFile(key: string) {
    const name = crypto.createHash('sha1').update(key).digest('hex');
    return path.join(this.diskDir, `${name}.json`);
  }

  private readDisk(key: string): { at: number; value: unknown } | null {
    try {
      const j = JSON.parse(fs.readFileSync(this.diskFile(key), 'utf8'));
      if (j && j.value != null && j.at) return { at: Number(j.at), value: j.value };
    } catch { /* chưa có */ }
    return null;
  }

  private writeDisk(key: string, at: number, value: unknown) {
    try {
      fs.mkdirSync(this.diskDir, { recursive: true });
      fs.writeFile(this.diskFile(key), JSON.stringify({ at, value }), () => {});
    } catch { /* bỏ qua */ }
  }

  private stamp(value: unknown, at: number) {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      return { ...(value as object), _cached_at: at };
    }
    return value;
  }

  private stampStale(value: unknown, reason: string) {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      return { ...(value as object), __stale: true, __stale_reason: reason, _cached_at: Date.now() - this.maxStale('/api/overview') };
    }
    return value;
  }

  private raceDeadline<T>(promise: Promise<T>, ms: number): Promise<T> {
    if (!ms) return promise;
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new ApiDeadline()), ms);
      promise.then(
        (v) => {
          clearTimeout(t);
          resolve(v);
        },
        (e) => {
          clearTimeout(t);
          reject(e);
        },
      );
    });
  }

  private load<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const running = this.inflight.get(key);
    if (running) return running as Promise<T>;
    const req = (async () => {
      const value = await fn();
      const at = Date.now();
      this.store.delete(key);
      this.store.set(key, { at, value });
      this.writeDisk(key, at, value);
      if (this.store.size > MAX_ENTRIES) this.store.delete(this.store.keys().next().value);
      return value;
    })().finally(() => this.inflight.delete(key));
    this.inflight.set(key, req);
    return req;
  }

  private handleDeadline(
    pathname: string,
    query: Record<string, string>,
    key: string,
    computing: Promise<unknown>,
    fn: () => Promise<unknown>,
  ): unknown {
    const maxStale = this.maxStale(pathname);
    const hit = this.store.get(key);
    if (hit && Date.now() - hit.at < maxStale) {
      console.warn('deadline: exact stale', pathname, query.__project);
      computing.catch((e) => console.warn('bg refresh after deadline', pathname, e?.message || e));
      return this.stampStale(hit.value, 'deadline');
    }
    const fb = this.findNewestStale(pathname, query.__project || '', maxStale);
    if (fb) {
      console.warn('deadline: project stale', pathname, query.__project);
      computing.catch((e) => console.warn('bg refresh after deadline', pathname, e?.message || e));
      this.load(key, fn).catch((e) => console.warn('bg load after deadline', pathname, e?.message || e));
      return this.stampStale(fb, 'deadline_project');
    }
    computing.catch((e) => console.warn('bg load (slow)', pathname, e?.message || e));
    throw new ServiceUnavailableException({
      error: 'slow',
      message: 'Dữ liệu đang tính, thử lại sau vài giây',
      retry_after_sec: 12,
    });
  }

  async cachedJson<T>(pathname: string, query: Record<string, string>, fn: () => Promise<T>): Promise<T> {
    const key = this.apiCacheKey(pathname, query);
    const ttl = this.cacheTtl(pathname);
    const maxStale = this.maxStale(pathname);
    let hit = this.store.get(key);
    if (!hit) {
      const disk = this.readDisk(key);
      if (disk && Date.now() - disk.at < maxStale) {
        hit = disk;
        this.store.set(key, disk);
      }
    }
    if (hit) {
      const age = Date.now() - hit.at;
      if (age < ttl) return this.stamp(hit.value, hit.at) as T;
      if (age < maxStale) {
        this.load(key, fn).catch((e) => console.warn('cache refresh:', pathname, e?.message || e));
        return this.stamp(hit.value, hit.at) as T;
      }
    }

    const computing = this.load(key, fn);
    const ms = this.deadlineMs(pathname);
    try {
      return (await this.raceDeadline(computing, ms)) as T;
    } catch (e) {
      if (e instanceof ApiDeadline) {
        return this.handleDeadline(pathname, query, key, computing, fn) as T;
      }
      throw e;
    }
  }
}