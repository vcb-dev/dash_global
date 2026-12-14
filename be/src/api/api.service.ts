import { Injectable, UnauthorizedException, NotFoundException } from '@nestjs/common';
import { runWithSchema, ALLOWED_SCHEMAS, ENV } from '../../lib/db';
import * as auth from '../../lib/auth';
import * as queries from '../../lib/queries';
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
      '/api/xuat-nhap-ton': (q) => queries.xuatNhapTon(q),
      '/api/hanh-dong': (q) => queries.hanhDong(q),
      '/api/phan-tich-dt': (q) => queries.phanTichDoanhThu(q),
      '/api/day-ton-xau': (q) => queries.dayTonXau(q),
      '/api/pheu-doanh-thu': (q) => queries.pheoDoanhThu(q),
      '/api/pheu-orders': (q) => queries.pheoOrders(q),
      '/api/spu-check': (q) => queries.spuCheck(q),
      '/api/spu-by-pk': (q) => queries.spuByPhanKhuc(q),
      '/api/filters': (q) => queries.filterOptions(q),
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
    const noCache =
      pathname === '/api/spu-check' ||
      pathname === '/api/spu-by-pk' ||
      pathname === '/api/pheu-orders';
    const body = noCache ? await run() : await this.cache.cachedJson(pathname, q, run);
    const maxAge = pathname === '/api/filters' ? 60 : 30;
    return { body, maxAge };
  }

  /** Các endpoint + param mặc định cần hâm sẵn — khớp đúng request FE bắn ở
   *  lần bấm đầu (mọi bộ lọc = 'All', pheu mặc định do_theo='phat_sinh'). */
  private warmTargets(from: string, to: string): Array<[string, Record<string, string>]> {
    return [
      ['/api/overview', { from, to }],
      ['/api/san-pham', { from, to }],
      ['/api/ton-kho', { from, to }],
      ['/api/hang-dang-ve', { from, to }],
      ['/api/xuat-nhap-ton', { from, to }],
      ['/api/hanh-dong', { from, to }],
      ['/api/phan-tich-dt', { from, to }],
      ['/api/day-ton-xau', { from, to }],
      ['/api/pheu-doanh-thu', { from, to, do_theo: 'phat_sinh' }],
    ];
  }

  /** Hâm sẵn tất cả endpoint cho từng dự án, dùng đúng khoảng ngày FE mặc định
   *  (WARM_FROM/WARM_TO; không set thì lấy min–max dữ liệu). Chạy tuần tự từng
   *  trang để lúc khởi động/hâm nền không chiếm hết kết nối DB của người dùng. */
  async warmCache() {
    // Khoảng ngày hâm sẵn phải TRÙNG khoảng FE dùng ở lần bấm đầu, nếu không
    // key cache lệch → hâm vô ích. Mặc định mirror DEFAULT_FROM/DEFAULT_TO trong
    // fe/src/App.jsx; đổi khoảng mặc định FE thì chỉnh WARM_FROM/WARM_TO trên
    // Railway cho khớp (không cần build lại BE).
    const warmFrom = String(ENV.WARM_FROM || '2026-10-01').trim();
    const warmTo = String(ENV.WARM_TO || '2026-11-26').trim();
    for (const project of ALLOWED_SCHEMAS) {
      const load = (pathname: string, query: Record<string, string>) => {
        const q = { ...query, __project: project };
        return this.cache.cachedJson(pathname, q, () =>
          runWithSchema(project, () => this.dispatch(pathname, q)),
        );
      };
      try {
        // Hâm luôn /api/filters (FE gọi lúc mở app để dựng dropdown).
        await load('/api/filters', {}).catch(() => {});
        const from = warmFrom;
        const to = warmTo;
        if (!from || !to) continue;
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
