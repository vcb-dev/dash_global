import { Injectable } from '@nestjs/common';

const API_CACHE_TTL = 180_000;
const FILTERS_CACHE_TTL = 600_000;

@Injectable()
export class ApiCacheService {
  private readonly store = new Map<string, { at: number; value: unknown }>();

  private cacheTtl(pathname: string) {
    if (pathname === '/api/filters') return FILTERS_CACHE_TTL;
    return API_CACHE_TTL;
  }

  private apiCacheKey(pathname: string, query: Record<string, string>) {
    return [
      pathname,
      query.__project || '',
      query.from || '',
      query.to || '',
      query.kho || '',
      query.phan_khuc || '',
      query.phan_nhom || '',
      query.ma_cu_moi || '',
      query.spu || '',
      query.ngay_snapshot || '',
      query.trang_thai_day || '',
      query.flag_eta || '',
      query.trang_thai || '',
      query.tuoi_cho || '',
      query.lead_bucket || '',
      query.cau_noi || '',
      query.pheu_buoc || '',
      query.do_theo || '',
      query.bucket || '',
      query.key || '',
    ].join('|');
  }

  async cachedJson<T>(pathname: string, query: Record<string, string>, fn: () => Promise<T>): Promise<T> {
    const key = this.apiCacheKey(pathname, query);
    const hit = this.store.get(key);
    if (hit && Date.now() - hit.at < this.cacheTtl(pathname)) return hit.value as T;
    const value = await fn();
    this.store.set(key, { at: Date.now(), value });
    if (this.store.size > 120) this.store.delete(this.store.keys().next().value);
    return value;
  }
}