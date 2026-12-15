import { Injectable } from '@nestjs/common';

const API_CACHE_TTL = 600_000;
const FILTERS_CACHE_TTL = 900_000;
// Hết TTL nhưng chưa quá mức này: trả bản cũ ngay, tính lại ở nền.
const MAX_STALE = 1_800_000;
const MAX_ENTRIES = 200;

const KEY_FIELDS = [
  'from', 'to', 'kho', 'phan_khuc', 'phan_nhom', 'ma_cu_moi', 'spu', 'ngay_snapshot',
  'trang_thai_day', 'flag_eta', 'trang_thai', 'tuoi_cho', 'lead_bucket', 'cau_noi',
  'pheu_buoc', 'do_theo', 'bucket', 'key',
];
// /api/filters chỉ đọc 3 tham số này (xem filterOptions) — đổi ngày không cần tính lại.
const FILTERS_KEY_FIELDS = ['ma_cu_moi', 'kho', 'phan_khuc'];

@Injectable()
export class ApiCacheService {
  private readonly store = new Map<string, { at: number; value: unknown }>();
  private readonly inflight = new Map<string, Promise<unknown>>();

  private cacheTtl(pathname: string) {
    if (pathname === '/api/filters') return FILTERS_CACHE_TTL;
    return API_CACHE_TTL;
  }

  private apiCacheKey(pathname: string, query: Record<string, string>) {
    const fields = pathname === '/api/filters' ? FILTERS_KEY_FIELDS : KEY_FIELDS;
    // 'All' và không truyền là cùng một bộ lọc.
    const values = fields.map((f) => (query[f] && query[f] !== 'All' ? query[f] : ''));
    return [pathname, query.__project || '', ...values].join('|');
  }

  /** Các request trùng key dùng chung một lần chạy query. */
  private load<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const running = this.inflight.get(key);
    if (running) return running as Promise<T>;
    const req = (async () => {
      const value = await fn();
      this.store.delete(key);
      this.store.set(key, { at: Date.now(), value });
      if (this.store.size > MAX_ENTRIES) this.store.delete(this.store.keys().next().value);
      return value;
    })().finally(() => this.inflight.delete(key));
    this.inflight.set(key, req);
    return req;
  }

  async cachedJson<T>(pathname: string, query: Record<string, string>, fn: () => Promise<T>): Promise<T> {
    const key = this.apiCacheKey(pathname, query);
    const hit = this.store.get(key);
    if (hit) {
      const age = Date.now() - hit.at;
      const ttl = this.cacheTtl(pathname);
      if (age < ttl) return hit.value as T;
      if (age < ttl + MAX_STALE) {
        this.load(key, fn).catch((e) => console.warn('cache refresh:', pathname, e.message));
        return hit.value as T;
      }
    }
    return this.load(key, fn);
  }
}
