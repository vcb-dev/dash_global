import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import zlib from 'zlib';
import { CODE_REV, ENV } from '../../lib/db';
import { conDung, hoi } from '../../lib/phienBanDuLieu';

type Entry = { at: number; value: unknown; json?: string; enc?: Map<string, Promise<Buffer>> };

export type ApiPayload = {
  json: string;
  etag: string | null;
  refreshing?: boolean;
  encode: (enc: 'br' | 'gzip') => Promise<Buffer>;
};

function compress(json: string, enc: 'br' | 'gzip'): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const done = (e: Error | null, b: Buffer) => (e ? reject(e) : resolve(b));
    if (enc === 'br') {
      zlib.brotliCompress(
        json,
        { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: json.length } },
        done,
      );
    } else {
      zlib.gzip(json, { level: 6 }, done);
    }
  });
}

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

/** Trang chỉ đọc database: chưa ai nạp gì mới thì số cũ vẫn đúng, không tính lại mỗi 10 phút. Trang có gọi nguồn ngoài (traffic, Sapo) không nằm ở đây. */
export const DB_ONLY_PATHS = new Set([
  '/api/overview',
  '/api/pheu-doanh-thu',
  '/api/ton-kho',
  '/api/san-pham',
  '/api/phan-tich-dt',
  '/api/hanh-dong',
  '/api/hang-dang-ve',
  '/api/filters',
]);
const DB_ONLY_MAX_MS = 6 * 3_600_000;
/** Không giới hạn thời gian tính nhưng được trả bản cũ trong lúc tính bản mới, như nhóm nặng. */
const STALE_OK_PATHS = new Set(['/api/dvkd', '/api/hanh-dong', '/api/tang-giam', '/api/so-gia', '/api/hang-dang-ve', '/api/du-kien-nhap', '/api/cross-sell', '/api/filters']);
const DISK_KEEP_MS = 25 * 3_600_000;
const DISK_SWEEP_MS = 3 * 3_600_000;

const KEY_FIELDS = [
  'from', 'to', 'kho', 'phan_khuc', 'phan_nhom', 'ma_cu_moi', 'spu', 'ngay_snapshot',
  'trang_thai_day', 'flag_eta', 'trang_thai', 'tuoi_cho', 'lead_bucket', 'cau_noi',
  'pheu_buoc', 'do_theo', 'bucket', 'key', 'kh_key', 'moc_pk',
];
/** Chỉ tính theo ngày cuối của bộ lọc: đổi ngày bắt đầu vẫn dùng lại kết quả cũ. */
const CHI_THEO_DEN = new Set(['/api/tang-giam', '/api/so-gia']);
const FILTERS_KEY_FIELDS = ['ma_cu_moi', 'kho', 'phan_khuc'];

class ApiDeadline extends Error {
  constructor() {
    super('API_DEADLINE');
    this.name = 'ApiDeadline';
  }
}

@Injectable()
export class ApiCacheService {
  private readonly store = new Map<string, Entry>();
  private readonly inflight = new Map<string, Promise<unknown>>();
  private readonly diskDir = path.join(process.cwd(), '.cache', 'api');

  constructor() {
    this.sweepDisk();
    setInterval(() => this.sweepDisk(), DISK_SWEEP_MS).unref();
    hoi();
    setInterval(() => hoi(), 60_000).unref();
  }

  /** Xóa bản lưu quá 25 giờ: không bao giờ được dùng lại (maxStale tối đa 24 giờ) mà chất đầy ổ đĩa. */
  private async sweepDisk() {
    for (const dir of [this.diskDir, path.join(process.cwd(), '.cache', 'overview')]) {
      const files = await fs.promises.readdir(dir).catch(() => [] as string[]);
      for (const f of files) {
        if (!/^[0-9a-f]{40}\.json$/.test(f)) continue;
        const p = path.join(dir, f);
        try {
          if (Date.now() - (await fs.promises.stat(p)).mtimeMs > DISK_KEEP_MS) await fs.promises.unlink(p);
        } catch { /* tệp vừa bị ghi lại hoặc xóa */ }
      }
    }
  }

  private isFresh(pathname: string, at: number) {
    const age = Date.now() - at;
    if (age < this.cacheTtl(pathname)) return true;
    return DB_ONLY_PATHS.has(pathname) && age < DB_ONLY_MAX_MS && conDung(at);
  }

  private cacheTtl(pathname: string) {
    if (pathname === '/api/filters') return FILTERS_CACHE_TTL;
    return API_CACHE_TTL;
  }

  private maxStale(pathname: string) {
    if (HEAVY_PATHS.has(pathname) || STALE_OK_PATHS.has(pathname)) {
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
    const boTu = CHI_THEO_DEN.has(pathname);
    const values = fields.map((f) => (query[f] && query[f] !== 'All' && !(boTu && f === 'from') ? query[f] : ''));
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

  private async readDisk(key: string): Promise<Entry | null> {
    try {
      const j = JSON.parse(await fs.promises.readFile(this.diskFile(key), 'utf8'));
      if (j && j.value != null && j.at) return { at: Number(j.at), value: j.value };
    } catch { /* chưa có */ }
    return null;
  }

  private writeDisk(key: string, at: number, json: string) {
    const file = this.diskFile(key);
    fs.promises
      .mkdir(this.diskDir, { recursive: true })
      .then(() => fs.promises.writeFile(file, `{"at":${at},"value":${json}}`))
      .catch(() => { /* bỏ qua */ });
  }

  private entryJson(entry: Entry) {
    if (entry.json === undefined) entry.json = JSON.stringify(this.stamp(entry.value, entry.at));
    return entry.json;
  }

  private payloadOf(key: string, entry: Entry | null, value: unknown): ApiPayload {
    if (!entry) {
      const json = JSON.stringify(value);
      return { json, etag: null, encode: (enc) => compress(json, enc) };
    }
    const json = this.entryJson(entry);
    const etag = `W/"${crypto.createHash('sha1').update(key).digest('hex').slice(0, 16)}-${entry.at}"`;
    return {
      json,
      etag,
      encode: (enc) => {
        if (!entry.enc) entry.enc = new Map();
        let p = entry.enc.get(enc);
        if (!p) {
          p = compress(json, enc);
          entry.enc.set(enc, p);
          p.catch(() => entry.enc?.delete(enc));
        }
        return p;
      },
    };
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
      const entry: Entry = { at, value };
      this.store.delete(key);
      this.store.set(key, entry);
      this.writeDisk(key, at, this.entryJson(entry));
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

  /** entry ≠ null khi trả đúng bản trong store (đã/sẽ serialize + nén một lần, dùng lại cho mọi request). */
  private async resolve(
    pathname: string,
    query: Record<string, string>,
    fn: () => Promise<unknown>,
  ): Promise<{ key: string; entry: Entry | null; value: unknown; refreshing?: boolean }> {
    const key = this.apiCacheKey(pathname, query);
    const maxStale = this.maxStale(pathname);
    let hit = this.store.get(key);
    if (!hit) {
      const disk = await this.readDisk(key);
      hit = this.store.get(key);
      if (!hit && disk && Date.now() - disk.at < maxStale) {
        hit = disk;
        this.store.set(key, disk);
      }
    }
    if (hit) {
      const age = Date.now() - hit.at;
      if (this.isFresh(pathname, hit.at)) return { key, entry: hit, value: hit.value };
      if (age < maxStale) {
        this.load(key, fn).catch((e) => console.warn('cache refresh:', pathname, e?.message || e));
        return { key, entry: hit, value: hit.value, refreshing: true };
      }
    }

    const computing = this.load(key, fn);
    const ms = this.deadlineMs(pathname);
    try {
      const value = await this.raceDeadline(computing, ms);
      const saved = this.store.get(key);
      return saved && saved.value === value ? { key, entry: saved, value } : { key, entry: null, value };
    } catch (e) {
      if (e instanceof ApiDeadline) {
        return { key, entry: null, value: this.handleDeadline(pathname, query, key, computing, fn) };
      }
      throw e;
    }
  }

  /** Hâm sẵn: còn mới thì thôi, cũ thì tính lại và CHỜ xong, để hâm lần lượt từng trang chứ không dồn vào database cùng lúc. */
  async warm(pathname: string, query: Record<string, string>, fn: () => Promise<unknown>): Promise<unknown> {
    const key = this.apiCacheKey(pathname, query);
    let hit = this.store.get(key);
    if (!hit) {
      const disk = await this.readDisk(key);
      hit = this.store.get(key) || disk || undefined;
      if (hit && Date.now() - hit.at < this.maxStale(pathname)) this.store.set(key, hit);
    }
    if (hit && this.isFresh(pathname, hit.at)) return hit.value;
    return this.load(key, fn);
  }

  async cachedJson<T>(pathname: string, query: Record<string, string>, fn: () => Promise<T>): Promise<T> {
    const { entry, value } = await this.resolve(pathname, query, fn);
    return (entry ? this.stamp(entry.value, entry.at) : value) as T;
  }

  /** Như cachedJson nhưng trả JSON đã serialize sẵn + ETag + bản nén dùng lại. */
  async cachedPayload(pathname: string, query: Record<string, string>, fn: () => Promise<unknown>): Promise<ApiPayload> {
    const { key, entry, value, refreshing } = await this.resolve(pathname, query, fn);
    const payload = this.payloadOf(key, entry, value);
    // Đang tính bản mới ở phía sau: báo cho FE biết để hỏi lại, và không cho trình duyệt giữ bản này.
    if (refreshing && payload.json.endsWith('}')) {
      const json = `${payload.json.slice(0, -1)},"_refreshing":true}`;
      return { json, etag: null, refreshing: true, encode: (enc) => compress(json, enc) };
    }
    return payload;
  }
}