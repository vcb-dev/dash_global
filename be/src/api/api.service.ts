import { Injectable, UnauthorizedException, NotFoundException } from '@nestjs/common';
import { runWithSchema, ALLOWED_SCHEMAS } from '../../lib/db';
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

  /** Tính sẵn màn hình mặc định (toàn bộ khoảng dữ liệu) cho từng dự án. */
  async warmCache() {
    for (const project of ALLOWED_SCHEMAS) {
      const load = (pathname: string, query: Record<string, string>) => {
        const q = { ...query, __project: project };
        return this.cache.cachedJson(pathname, q, () =>
          runWithSchema(project, () => this.dispatch(pathname, q)),
        );
      };
      try {
        const filters = (await load('/api/filters', {})) as {
          date_bounds?: { min?: string; max?: string };
        };
        const { min, max } = filters.date_bounds || {};
        if (!min || !max) continue;
        // Lần lượt từng trang để lúc khởi động không chiếm hết kết nối DB.
        await load('/api/overview', { from: min, to: max });
        await load('/api/pheu-doanh-thu', { from: min, to: max, do_theo: 'phat_sinh' });
      } catch (e) {
        console.warn('warm cache:', project, e.message);
      }
    }
  }
}
