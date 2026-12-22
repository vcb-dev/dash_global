import { Injectable, UnauthorizedException, NotFoundException } from '@nestjs/common';
import { runWithSchema, ALLOWED_SCHEMAS, ENV, dbActiveLevel } from '../../lib/db';
import * as auth from '../../lib/auth';
import * as queries from '../../lib/queries';
import { duKienNhap } from '../../lib/duKienNhap';
import { dvkd } from '../../lib/dvkd';
import { ApiCacheService } from './api-cache.service';
import { resolveProject } from './project.util';

type ReqLike = { headers: { cookie?: string } };

@Injectable()
export class ApiService {
  constructor(private readonly cache: ApiCacheService) {}

  me(req: ReqLike) {
    const user = auth.getUser(req);
    return {
      user: user || null,
      authenticated: !!user,
      passwordLogin: auth.passwordAuthEnabled(),
      google: auth.googleEnabled(),
      devLogin: auth.devLoginEnabled(),
      projects:
        user && user.projects && user.projects.length
          ? user.projects
          : user
            ? Array.from(ALLOWED_SCHEMAS)
            : [],
      defaultProject: user ? resolveProject({}, user) : null,
    };
  }

  private ensureUser(req: ReqLike) {
    const user = auth.getUser(req);
    if (auth.authRequired() && !user) {
      throw new UnauthorizedException({ error: 'unauthorized' });
    }
    return user;
  }

  private async dispatch(pathname: string, query: Record<string, string>) {
    const map: Record<string, (q: Record<string, string>) => Promise<unknown>> = {
      '/api/overview': (q) => queries.overview(q),
      '/api/san-pham': (q) => queries.sanPham(q),
      '/api/ton-kho': (q) => queries.tonKho(q),
      '/api/ton-kho-chitiet': (q) => queries.tonKhoChiTiet(q),
      '/api/hang-dang-ve': (q) => queries.hangDangVe(q),
      '/api/hanh-dong': (q) => queries.hanhDong(q),
      '/api/phan-tich-dt': (q) => queries.phanTichDoanhThu(q),
      '/api/phan-tich-dt-kh': (q) => queries.phanTichDtKhOrders(q),
      '/api/day-ton-xau': (q) => queries.dayTonXau(q),
      '/api/pheu-doanh-thu': (q) => queries.pheoDoanhThu(q),
      '/api/pheu-orders': (q) => queries.pheoOrders(q),
      '/api/spu-check': (q) => queries.spuCheck(q),
      '/api/spu-by-pk': (q) => queries.spuByPhanKhuc(q),
      '/api/filters': (q) => queries.filterOptions(q),
      '/api/du-kien-nhap': (q) => duKienNhap(q),
      '/api/dvkd': (q) => dvkd(q),
    };
    const fn = map[pathname];
    if (!fn) throw new NotFoundException({ error: 'not found' });
    return fn(query);
  }

  async handle(
    pathname: string,
    query: Record<string, string>,
    req: ReqLike,
  ): Promise<{ body: unknown; maxAge: number }> {
    const user = this.ensureUser(req);
    const project = resolveProject(query, user);
    const q = { ...query, __project: project };
    const run = () => runWithSchema(project, () => this.dispatch(pathname, q));
    const body = await this.cache.cachedJson(pathname, q, run);
    const maxAge = pathname === '/api/filters' ? 60 : 30;
    return { body, maxAge };
  }

  /** Các endpoint trọng tâm cần hâm sẵn — giữ pool DB nhẹ cho request người dùng thật. */
  private warmTargets(from: string, to: string): Array<[string, Record<string, string>]> {
    return [
      ['/api/overview', { from, to }],
      ['/api/pheu-doanh-thu', { from, to, do_theo: 'phat_sinh' }],
      ['/api/ton-kho', { from, to }],
      ['/api/day-ton-xau', { from, to }],
      ['/api/san-pham', { from, to }],
      ['/api/phan-tich-dt', { from, to }],
    ];
  }

  /** Khoảng hâm sẵn: WARM_FROM/TO nếu có; không thì ~WARM_DAYS ngày tính từ max dữ liệu (không hâm cả min–max). */
  private warmDateRange(
    bounds: { min?: string; max?: string } | null | undefined,
    envFrom: string,
    envTo: string,
  ): { from: string; to: string } | null {
    const to = envTo || bounds?.max || '';
    if (!to) return null;
    if (envFrom) return { from: envFrom, to };
    const maxDays = Math.max(7, Math.min(90, Number(ENV.WARM_DAYS || 35)));
    const minBound = bounds?.min || to;
    const end = new Date(`${to}T12:00:00Z`);
    const start = new Date(end);
    start.setUTCDate(start.getUTCDate() - (maxDays - 1));
    let from = start.toISOString().slice(0, 10);
    if (from < minBound) from = minBound;
    return { from, to };
  }

  /** Hâm sẵn tất cả endpoint cho từng dự án (WARM_FROM/WARM_TO hoặc WARM_DAYS). Chạy tuần tự từng trang. */
  async warmCache() {
    const busy = Math.max(2, Number(ENV.WARM_SKIP_DB_ACTIVE || 3));
    if (dbActiveLevel() >= busy) {
      console.warn('warm cache: skip — DB đang bận (active >=', busy, ')');
      return;
    }
    // Khoảng ngày hâm sẵn phải TRÙNG khoảng FE dùng ở lần bấm đầu, nếu không
    // key cache lệch → hâm vô ích. Mặc định mirror DEFAULT_FROM/DEFAULT_TO trong
    // fe/src/App.jsx; đổi khoảng mặc định FE thì chỉnh WARM_FROM/WARM_TO trên
    // Railway cho khớp (không cần build lại BE).
    const envFrom = String(ENV.WARM_FROM || '').trim();
    const envTo = String(ENV.WARM_TO || '').trim();
    for (const project of ALLOWED_SCHEMAS) {
      const load = (pathname: string, query: Record<string, string>) => {
        const q = { ...query, __project: project };
        return this.cache.cachedJson(pathname, q, () =>
          runWithSchema(project, () => this.dispatch(pathname, q)),
        );
      };
      try {
        // Hâm luôn /api/filters (FE gọi lúc mở app để dựng dropdown) và lấy date_bounds thật khi không cấu hình WARM_FROM/TO.
        const filters = (await load('/api/filters', {}).catch(() => null)) as {
          date_bounds?: { min?: string; max?: string };
        } | null;
        const range = this.warmDateRange(filters?.date_bounds, envFrom, envTo);
        if (!range) continue;
        const { from, to } = range;
        for (const [pathname, query] of this.warmTargets(from, to)) {
          await load(pathname, query).catch((e) =>
            console.warn('warm cache:', project, pathname, e?.message || e),
          );
        }
      } catch (e) {
        console.warn('warm cache:', project, e.message);
      }
    }
  }
}
