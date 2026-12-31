import { Injectable, ForbiddenException, UnauthorizedException, NotFoundException } from '@nestjs/common';
import { runWithSchema, ALLOWED_SCHEMAS, ENV, dbActiveLevel } from '../../lib/db';
import * as auth from '../../lib/auth';
import * as queries from '../../lib/queries';
import { duKienNhap } from '../../lib/duKienNhap';
import { dvkd } from '../../lib/dvkd';
import { dayTonXauTeam } from '../../lib/dayTonXauTeam';
import { hanhDongDat } from '../../lib/hanhDongDat';
import { crossSell } from '../../lib/crossSell';
import { soGia, tangGiam } from '../../lib/maGiam';
import { ApiCacheService, type ApiPayload, DB_ONLY_PATHS } from './api-cache.service';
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
            ? auth.ALL_PROJECTS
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
      '/api/hanh-dong': (q) => hanhDongDat(q),
      '/api/tang-giam': (q) => tangGiam(q),
      '/api/so-gia': (q) => soGia(q),
      '/api/phan-tich-dt': (q) => queries.phanTichDoanhThu(q),
      '/api/phan-tich-dt-kh': (q) => queries.phanTichDtKhOrders(q),
      '/api/day-ton-xau': (q) => dayTonXauTeam(q),
      '/api/pheu-doanh-thu': (q) => queries.pheoDoanhThu(q),
      '/api/pheu-orders': (q) => queries.pheoOrders(q),
      '/api/spu-check': (q) => queries.spuCheck(q),
      '/api/spu-by-pk': (q) => queries.spuByPhanKhuc(q),
      '/api/filters': (q) => queries.filterOptions(q),
      '/api/du-kien-nhap': (q) => duKienNhap(q),
      '/api/dvkd': (q) => dvkd(q),
      '/api/cross-sell': (q) => crossSell(q),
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

  /** Như handle nhưng trả JSON serialize sẵn + ETag + nén dùng lại từ cache (không stringify/nén lại mỗi request). */
  async handlePayload(
    pathname: string,
    query: Record<string, string>,
    req: ReqLike,
  ): Promise<{ payload: ApiPayload; maxAge: number }> {
    const user = this.ensureUser(req);
    // Bảng so giá có số của cả hai thị trường: chỉ người xem được cả hai mới mở được.
    if (pathname === '/api/so-gia' && user?.projects?.length && !['vietnam', 'global'].every((p) => user.projects.includes(p))) {
      throw new ForbiddenException({ error: 'forbidden' });
    }
    const project = resolveProject(query, user);
    const q = { ...query, __project: project };
    const run = () => runWithSchema(project, () => this.dispatch(pathname, q));
    const payload = await this.cache.cachedPayload(pathname, q, run);
    const maxAge = pathname === '/api/filters' ? 60 : 30;
    return { payload, maxAge };
  }

  /** Các endpoint trọng tâm cần hâm sẵn — giữ pool DB nhẹ cho request người dùng thật. */
  private warmTargets(from: string, to: string, project: string): Array<[string, Record<string, string>]> {
    const targets: Array<[string, Record<string, string>]> = [
      ['/api/overview', { from, to }],
      ['/api/pheu-doanh-thu', { from, to, do_theo: 'phat_sinh' }],
      ['/api/ton-kho', { from, to }],
      ['/api/day-ton-xau', { from, to }],
      ['/api/san-pham', { from, to }],
      ['/api/phan-tich-dt', { from, to }],
      ['/api/hanh-dong', { from, to }],
    ];
    // Nguồn ngoài đã có cache riêng (Sheet 10', Sapo 30') nên hâm không tăng lượt gọi.
    if (project !== 'do_da') targets.push(['/api/dvkd', { from, to }], ['/api/tang-giam', { from, to }], ['/api/so-gia', { from, to }]);
    // Chỉ VN có trang này (FE ẩn ở Global).
    if (project === 'vietnam') targets.push(['/api/du-kien-nhap', { from, to }]);
    return targets;
  }

  /**
   * Khoảng hâm sẵn: WARM_FROM/TO nếu có. Không thì đúng khoảng FE mở mặc định (defaultWeekToTodayRange ở
   * fe/src/components/DateRangeField.jsx): đến = min(hôm nay giờ VN, max dữ liệu), từ = thứ Hai tuần đó.
   * Trước đây hâm ~35 ngày → khóa cache không trùng lần mở đầu của FE nên hâm vô ích.
   * WARM_DAYS (nếu đặt) hâm thêm ~N ngày tính từ max dữ liệu.
   */
  private warmDateRanges(
    bounds: { min?: string; max?: string } | null | undefined,
    envFrom: string,
    envTo: string,
  ): Array<{ from: string; to: string; caThang?: boolean }> {
    const todayVn = new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' }).slice(0, 10);
    const to = envTo || (bounds?.max && bounds.max < todayVn ? bounds.max : todayVn);
    if (envFrom) return [{ from: envFrom, to }];
    const clampMin = (ymd: string) => (bounds?.min && ymd < bounds.min ? bounds.min : ymd);
    const monday = new Date(`${to}T00:00:00Z`);
    monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
    const ranges: Array<{ from: string; to: string; caThang?: boolean }> = [{ from: clampMin(monday.toISOString().slice(0, 10)), to }];
    // Từ đầu tháng đến nay: khoảng hay được lọc nhất sau khoảng mặc định, mà cũng nặng nhất.
    const dauThang = clampMin(`${to.slice(0, 7)}-01`);
    if (dauThang !== ranges[0].from) ranges.push({ from: dauThang, to, caThang: true });
    if (ENV.WARM_DAYS && bounds?.max) {
      const maxDays = Math.max(7, Math.min(90, Number(ENV.WARM_DAYS)));
      const start = new Date(`${bounds.max}T12:00:00Z`);
      start.setUTCDate(start.getUTCDate() - (maxDays - 1));
      ranges.push({ from: clampMin(start.toISOString().slice(0, 10)), to: bounds.max });
    }
    return ranges;
  }

  /** Hâm sẵn tất cả endpoint cho từng dự án (WARM_FROM/WARM_TO hoặc WARM_DAYS). Chạy tuần tự từng trang. */
  async warmCache(): Promise<boolean> {
    const busy = Math.max(2, Number(ENV.WARM_SKIP_DB_ACTIVE || 3));
    if (dbActiveLevel() >= busy) {
      console.warn('warm cache: skip — DB đang bận (active >=', busy, ')');
      return false;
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
        return this.cache.warm(pathname, q, () =>
          runWithSchema(project, () => this.dispatch(pathname, q)),
        );
      };
      try {
        // Hâm luôn /api/filters (FE gọi lúc mở app để dựng dropdown) và lấy date_bounds thật khi không cấu hình WARM_FROM/TO.
        const filters = (await load('/api/filters', {}).catch(() => null)) as {
          date_bounds?: { min?: string; max?: string };
        } | null;
        for (const { from, to, caThang } of this.warmDateRanges(filters?.date_bounds, envFrom, envTo)) {
          for (const [pathname, query] of this.warmTargets(from, to, project)) {
            if (caThang && !DB_ONLY_PATHS.has(pathname)) continue;
            await load(pathname, query).catch((e) =>
              console.warn('warm cache:', project, pathname, e?.message || e),
            );
          }
        }
      } catch (e) {
        console.warn('warm cache:', project, e.message);
      }
    }
    return true;
  }
}
