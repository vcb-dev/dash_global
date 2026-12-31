import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, apiOrigin, clearApiCache, getJson, getCurrentProject, setCurrentProject } from './lib/api';
import { ChartFilterContext, toFullKho } from './lib/chartFilter';
import { detachPushOnLogout, usePushSync } from './lib/push';
import NotificationBell from './components/NotificationBell';
import KhoChon from './components/KhoChon';
import Login from './pages/Login';
import DateField, { nearestValid } from './components/DateField';
import DateRangeField, { defaultWeekToTodayRange } from './components/DateRangeField';
import PageLoading from './components/PageLoading';
import logoVcb from './assets/logo-vcb.png';

// Code-split từng trang dash — chỉ tải JS (gồm chart.js) khi mở trang đó,
// giảm bundle lần đầu. Login giữ eager cho màn đăng nhập.
// Mỗi loader khai báo một lần, dùng cho cả lazy() và prefetch chunk khi hover.
const IMPORT_PAGE = {
  'day-ton-xau': () => import('./pages/DayTonXau'),
  'du-kien-nhap': () => import('./pages/DuKienNhap'),
  dvkd: () => import('./pages/DonViKinhDoanh'),
  'hang-dang-ve': () => import('./pages/HangDangVe'),
  'hanh-dong': () => import('./pages/HanhDong'),
  overview: () => import('./pages/Overview'),
  'phan-tich-dt': () => import('./pages/PhanTichDt'),
  'pheu-doanh-thu': () => import('./pages/PheuDoanhThu'),
  'san-pham': () => import('./pages/SanPham'),
  'ton-kho': () => import('./pages/TonKho'),
};
const DayTonXau = lazy(IMPORT_PAGE['day-ton-xau']);
const DuKienNhap = lazy(IMPORT_PAGE['du-kien-nhap']);
const DonViKinhDoanh = lazy(IMPORT_PAGE.dvkd);
const HangDangVe = lazy(IMPORT_PAGE['hang-dang-ve']);
const HanhDong = lazy(IMPORT_PAGE['hanh-dong']);
const Overview = lazy(IMPORT_PAGE.overview);
const PhanTichDt = lazy(IMPORT_PAGE['phan-tich-dt']);
const PheuDoanhThu = lazy(IMPORT_PAGE['pheu-doanh-thu']);
const SanPham = lazy(IMPORT_PAGE['san-pham']);
const TonKho = lazy(IMPORT_PAGE['ton-kho']);
// Tải JS trang đang mở song song với /api/me, /api/filters thay vì đợi xong mới tải.
(IMPORT_PAGE[location.hash.replace('#', '')] || IMPORT_PAGE.overview)().catch(() => {});

const PAGES = [
  {
    id: 'overview',
    label: 'Tổng quan điều hành',
    short: 'Tổng quan',
    group: 'Điều hành',
    title: 'Tổng quan điều hành',
    note: '',
  },
  {
    id: 'pheu-doanh-thu',
    label: 'Phễu doanh thu',
    short: 'Phễu DT',
    group: 'Điều hành',
    title: 'Phễu doanh thu',
    note: '',
  },
  {
    id: 'hanh-dong',
    label: 'Hành động tuần này',
    short: 'Hành động',
    group: 'Điều hành',
    title: 'Hành động tuần này',
  },
  {
    id: 'san-pham',
    label: 'Sản phẩm & phân khúc',
    short: 'Sản phẩm',
    group: 'Kinh doanh & sản phẩm',
    title: 'Sản phẩm & phân khúc',
    an: ['global'], // Global xem ở trang Sản phẩm (dvkd)
  },
  {
    id: 'phan-tich-dt',
    label: 'Chi tiết doanh thu',
    short: 'CT DT',
    group: 'Kinh doanh & sản phẩm',
    title: 'Chi tiết doanh thu',
  },
  {
    id: 'dvkd',
    label: 'Đơn vị kinh doanh',
    short: 'ĐVKD',
    group: 'Kinh doanh & sản phẩm',
    title: 'Đơn vị kinh doanh',
    labelGlobal: 'Sản phẩm',
    truocGlobal: 'phan-tich-dt', // Global: đứng ngay trên trang này
    an: ['do_da'],
  },
  {
    id: 'ton-kho',
    label: 'Tồn kho cuối kỳ',
    short: 'Tồn kho',
    group: 'Tồn kho & cung ứng',
    title: 'Tồn kho cuối kỳ',
  },
  {
    id: 'day-ton-xau',
    label: 'Hiệu quả đẩy tồn xấu',
    short: 'Đẩy tồn',
    group: 'Tồn kho & cung ứng',
    title: 'Hiệu quả đẩy tồn xấu',
  },
  {
    id: 'hang-dang-ve',
    label: 'Hàng đang về & ETA',
    short: 'ETA',
    group: 'Tồn kho & cung ứng',
    title: 'Hàng đang về & ETA',
    an: ['do_da'], // file PO chưa có mã Đồ da
  },
  {
    id: 'du-kien-nhap',
    label: 'Dự kiến nhập hàng',
    short: 'Nhập hàng',
    group: 'Tồn kho & cung ứng',
    title: 'Dự kiến nhập hàng',
    project: 'vietnam',
    note: 'Kế hoạch đặt hàng theo ISR: bán chạy tồn ít lên đầu. Dữ liệu Sapo, tự cập nhật.',
  },
];

const KHOS = [
  { id: 'All', label: 'Tất cả' },
  { id: 'KHO NHẬT BẢN', label: 'Nhật có VAT' },
  { id: 'KHO NHẬT BẢN KHÔNG VAT', label: 'Nhật không VAT' },
  { id: 'KHO THÁI LAN', label: 'Thái' },
  { id: 'KHO MỸ', label: 'Mỹ' },
];

const INITIAL_DEFAULT_RANGE = defaultWeekToTodayRange();
const RANGE_STORAGE_KEY = 'vcb_dash_range';

function loadSavedRange() {
  try {
    const raw = sessionStorage.getItem(RANGE_STORAGE_KEY);
    if (!raw) return null;
    const j = JSON.parse(raw);
    if (j?.from && j?.to && String(j.from) <= String(j.to)) {
      return { from: String(j.from), to: String(j.to) };
    }
  } catch {
    /* ignore */
  }
  return null;
}

function saveRange(from, to) {
  try {
    sessionStorage.setItem(RANGE_STORAGE_KEY, JSON.stringify({ from, to }));
  } catch {
    /* ignore */
  }
}

const TEN_THI_TRUONG = { global: 'Global', vietnam: 'VN', do_da: 'Đồ da' };
const coTrang = (p, project) => (!p.project || p.project === project) && !(p.an || []).includes(project);

function groupPages(project) {
  const groups = [];
  const ds = PAGES.filter((x) => coTrang(x, project));
  if (project === 'global') {
    for (const p of ds.filter((x) => x.truocGlobal)) {
      ds.splice(ds.indexOf(p), 1);
      ds.splice(ds.findIndex((x) => x.id === p.truocGlobal), 0, p);
    }
  }
  for (const p of ds) {
    let g = groups.find((x) => x.title === p.group);
    if (!g) {
      g = { title: p.group, items: [] };
      groups.push(g);
    }
    g.items.push(p);
  }
  return groups;
}

const GROUP_ICON = {
  'Điều hành': (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
      <rect x="3" y="3" width="7" height="7" rx="1.5" />
      <rect x="14" y="3" width="7" height="7" rx="1.5" />
      <rect x="3" y="14" width="7" height="7" rx="1.5" />
      <rect x="14" y="14" width="7" height="7" rx="1.5" />
    </svg>
  ),
  'Kinh doanh & sản phẩm': (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
      <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
      <path d="M3.3 7 12 12l8.7-5M12 22V12" />
    </svg>
  ),
  'Tồn kho & cung ứng': (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
      <path d="M3 9.5 12 4l9 5.5V20a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9.5z" />
      <path d="M9 21V12h6v9" />
    </svg>
  ),
};

function pageGroup(pageId) {
  return PAGES.find((p) => p.id === pageId)?.group || PAGES[0].group;
}

export default function App() {
  const savedRange = useMemo(() => loadSavedRange(), []);
  const [page, setPage] = useState(() => {
    const hash = location.hash.replace('#', '');
    return PAGES.some((p) => p.id === hash) ? hash : 'overview';
  });
  const [from, setFrom] = useState(savedRange?.from || INITIAL_DEFAULT_RANGE.from);
  const [to, setTo] = useState(savedRange?.to || INITIAL_DEFAULT_RANGE.to);
  const [kho, setKho] = useState('All');
  const [phanKhuc, setPhanKhuc] = useState('All');
  const [phanNhom, setPhanNhom] = useState('All');
  const [maCuMoi, setMaCuMoi] = useState('All');
  const [spu, setSpu] = useState('All');
  const [spuInput, setSpuInput] = useState('');
  const [ngaySnapshot, setNgaySnapshot] = useState('');
  const [trangThaiDay, setTrangThaiDay] = useState('All');
  const [flagEta, setFlagEta] = useState('All');
  const [trangThai, setTrangThai] = useState('All');
  const [tuoiCho, setTuoiCho] = useState('All');
  const [leadBucket, setLeadBucket] = useState('All');
  const [cauNoi, setCauNoi] = useState('All');
  const [pheuBuoc, setPheuBuoc] = useState('All');
  const [rangeBackup, setRangeBackup] = useState(null);
  const [rangeReady, setRangeReady] = useState(!!savedRange);
  const [applied, setApplied] = useState({
    from: savedRange?.from || INITIAL_DEFAULT_RANGE.from,
    to: savedRange?.to || INITIAL_DEFAULT_RANGE.to,
    kho: 'All',
    phan_khuc: 'All',
    phan_nhom: 'All',
    ma_cu_moi: 'All',
    spu: 'All',
    ngay_snapshot: '',
    trang_thai_day: 'All',
    flag_eta: 'All',
    trang_thai: 'All',
    tuoi_cho: 'All',
    lead_bucket: 'All',
    cau_noi: 'All',
    pheo_buoc: 'All',
  });
  const [user, setUser] = useState(null);
  usePushSync(user);
  const [authReady, setAuthReady] = useState(false);
  const [project, setProject] = useState(getCurrentProject());
  const [filterOpts, setFilterOpts] = useState({ phan_khuc: [], phan_nhom: [] });
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [navOpen, setNavOpen] = useState(false);
  const [doTheo, setDoTheo] = useState('phat_sinh');
  const [openNavGroups, setOpenNavGroups] = useState(() => [
    pageGroup(
      typeof location !== 'undefined' ? location.hash.replace('#', '') : 'overview'
    ),
  ]);
  const navClickTimer = useRef(null);
  const debounceRef = useRef(null);
  const pendingPatchRef = useRef({});
  const stateRef = useRef({});
  const filters = useMemo(() => applied, [applied]);

  // Prefetch dữ liệu một trang khi hover/focus mục sidebar → lúc bấm thật thì
  // data đã nằm sẵn trong cache (render tức thì thay vì chờ BE). api() tự cache
  // + gộp request trùng nên gọi lặp lại là rẻ. id trang trùng path /api/<id>.
  const prefetchPage = useCallback(
    (id) => {
      if (!id || id === page) return;
      // Tải trước chunk JS của trang (lazy) để lần đầu vào không chờ tải module.
      IMPORT_PAGE[id]?.().catch(() => {});
      const f = id === 'pheu-doanh-thu' ? { ...filters, do_theo: doTheo } : filters;
      api(`/api/${id}`, f).catch(() => {});
    },
    [filters, doTheo, page]
  );

  const meta = PAGES.find((p) => p.id === page) || {};
  const navGroups = useMemo(() => groupPages(project), [project]);
  const allNavTitles = useMemo(() => navGroups.map((g) => g.title), [navGroups]);

  useEffect(() => {
    if (!coTrang(meta, project)) setPage(meta.id === 'san-pham' ? 'dvkd' : 'overview');
  }, [meta, project]);

  useEffect(() => {
    const g = pageGroup(page);
    setOpenNavGroups((cur) => (cur.includes(g) ? cur : [...cur, g]));
  }, [page]);

  useEffect(() => () => clearTimeout(navClickTimer.current), []);

  stateRef.current = {
    from,
    to,
    kho,
    phanKhuc,
    phanNhom,
    maCuMoi,
    spu,
    spuInput,
    ngaySnapshot,
    trangThaiDay,
    flagEta,
    trangThai,
    tuoiCho,
    leadBucket,
    cauNoi,
    pheuBuoc,
    rangeBackup,
  };

  useEffect(() => {
    getJson('/api/me')
      .then((me) => {
        let u = me.authenticated ? me.user : null;
        // JWT cũ chưa có `projects` → bù từ top-level `me.projects` do BE trả về
        if (u && (!u.projects || !u.projects.length) && Array.isArray(me.projects) && me.projects.length) {
          u = { ...u, projects: me.projects };
        }
        setUser(u);
        setAuthReady(true);
        if (u && u.projects && u.projects.length) {
          const cur = getCurrentProject();
          const next = u.projects.includes(cur) ? cur : u.projects[0];
          if (next !== cur) setCurrentProject(next);
          setProject(next);
        }
      })
      .catch(() => {
        setUser(null);
        setAuthReady(true);
      });
  }, []);

  useEffect(() => {
    const onProj = (e) => setProject(e.detail || getCurrentProject());
    window.addEventListener('project:changed', onProj);
    return () => window.removeEventListener('project:changed', onProj);
  }, []);

  useEffect(() => {
    const onUnauth = () => {
      clearApiCache({ persisted: true });
      setUser(null);
    };
    window.addEventListener('auth:unauthorized', onUnauth);
    return () => window.removeEventListener('auth:unauthorized', onUnauth);
  }, []);

  useEffect(() => {
    if (!user) return undefined;
    // Lỗi (backend đang khởi động lại, mất mạng): giữ danh sách đang có và tự gọi lại, không để bộ lọc trống.
    let bo = false;
    let hen;
    const nap = (lan) => {
      api('/api/filters', applied)
        .then((r) => !bo && setFilterOpts(r))
        .catch((e) => {
          if (!bo && e?.code !== 401) hen = setTimeout(() => nap(lan + 1), Math.min(2000 * lan, 15000));
        });
    };
    nap(1);
    return () => {
      bo = true;
      clearTimeout(hen);
    };
  }, [user, project, applied.ma_cu_moi, applied.kho, applied.phan_khuc]);

  // Đổi project → reset kho về "Tất cả" (kho global và vietnam khác nhau hoàn toàn).
  // Chỉ chạy khi thật sự đổi project. Nếu chạy cả lúc mở trang, lệnh áp lọc trễ
  // (applySoon) sẽ ghi đè khoảng ngày thật khi /api/filters trả về nhanh.
  const prevProjectRef = useRef(project);
  useEffect(() => {
    if (prevProjectRef.current === project) return;
    prevProjectRef.current = project;
    setKhoNow('All');
    setPkNow('All');
    setNhomNow('All');
    setMaNow('All');
    setNgaySnapshot('');
  }, [project]);

  const validDays = filterOpts.data_days || [];
  const dateBounds = filterOpts.date_bounds;

  useEffect(() => {
    if (!user || !dateBounds?.min || !dateBounds?.max) return;
    // Khoảng đã chọn thì giữ, trừ khi vượt ngày cuối đã đủ dữ liệu (khoảng lưu từ lần mở trước, đổi thị trường).
    if (rangeReady && to <= dateBounds.max) return;
    const { min, max } = dateBounds;
    const defRange = defaultWeekToTodayRange(dateBounds);
    const stillDefault =
      from === INITIAL_DEFAULT_RANGE.from && to === INITIAL_DEFAULT_RANGE.to;
    let nextFrom = stillDefault ? defRange.from : from;
    let nextTo = stillDefault ? defRange.to : to;
    // Clamp nếu đang chọn vượt mốc data đã kéo (vd. 28 khi DT chỉ tới 25)
    if (nextTo > max) nextTo = max;
    if (nextFrom > max) nextFrom = min;
    if (nextFrom < min) nextFrom = min;
    if (nextFrom > nextTo) nextFrom = nextTo;
    setFrom(nextFrom);
    setTo(nextTo);
    saveRange(nextFrom, nextTo);
    if (stillDefault) setRangeBackup(null);
    setApplied((prev) => ({ ...prev, from: nextFrom, to: nextTo }));
    setRangeReady(true);
  }, [user, dateBounds, rangeReady, from, to]);

  function todayVn() {
    return new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' }).slice(0, 10);
  }

  function commitFrom(ymd) {
    const set = new Set(validDays);
    const cap = dateBounds?.max && dateBounds.max < todayVn() ? dateBounds.max : todayVn();
    let next = nearestValid(ymd, set, true);
    if (dateBounds?.min && next < dateBounds.min) next = dateBounds.min;
    if (next > cap) next = cap;
    if (to && next > to) next = nearestValid(to, set, false);
    setFrom(next);
    setNgaySnapshot('');
    applyPatchSoon({ from: next, ngay_snapshot: '' });
  }

  function commitTo(ymd) {
    const set = new Set(validDays);
    const cap = dateBounds?.max && dateBounds.max < todayVn() ? dateBounds.max : todayVn();
    let next = nearestValid(ymd, set, false);
    if (dateBounds?.min && next < dateBounds.min) next = dateBounds.min;
    if (next > cap) next = cap;
    if (from && next < from) next = nearestValid(from, set, true);
    setTo(next);
    setNgaySnapshot('');
    applyPatchSoon({ to: next, ngay_snapshot: '' });
  }

  function clampRangeYmd(ymd, cap) {
    let v = ymd;
    if (v > cap) v = cap;
    if (dateBounds?.min && v < dateBounds.min) v = dateBounds.min;
    if (dateBounds?.max && v > dateBounds.max) v = dateBounds.max;
    return v;
  }

  function commitDateRange(fYmd, tYmd) {
    const cap =
      dateBounds?.max && dateBounds.max < todayVn() ? dateBounds.max : todayVn();
    let nextFrom = clampRangeYmd(fYmd, cap);
    let nextTo = clampRangeYmd(tYmd, cap);
    if (nextFrom > nextTo) [nextFrom, nextTo] = [nextTo, nextFrom];
    setFrom(nextFrom);
    setTo(nextTo);
    saveRange(nextFrom, nextTo);
    setNgaySnapshot('');
    applyPatchNow({ from: nextFrom, to: nextTo, ngay_snapshot: '' });
  }
  useEffect(() => {
    location.hash = page;
  }, [page]);

  // Link nội bộ (<a href="#trang">) trong các trang → chuyển trang.
  useEffect(() => {
    const onHash = () => {
      const h = location.hash.replace('#', '');
      if (PAGES.some((p) => p.id === h)) setPage((cur) => (cur === h ? cur : h));
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    document.body.classList.toggle('nav-lock', navOpen);
    if (!navOpen) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') setNavOpen(false);
    };
    const onResize = () => {
      if (window.matchMedia('(min-width: 1101px)').matches) setNavOpen(false);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onResize);
      document.body.classList.remove('nav-lock');
    };
  }, [navOpen]);

  async function logout() {
    await detachPushOnLogout();
    try {
      await fetch(`${apiOrigin()}/auth/logout`, { method: 'POST', credentials: 'include' });
    } catch {
      /* ignore */
    }
    clearApiCache({ persisted: true });
    setUser(null);
  }

  function buildFilters(patch = {}) {
    const s = stateRef.current;
    return {
      from: s.from,
      to: s.to,
      kho: s.kho,
      phan_khuc: s.phanKhuc,
      phan_nhom: s.phanNhom,
      ma_cu_moi: s.maCuMoi,
      spu: s.spu,
      ngay_snapshot: s.ngaySnapshot,
      trang_thai_day: s.trangThaiDay,
      flag_eta: s.flagEta,
      trang_thai: s.trangThai,
      tuoi_cho: s.tuoiCho,
      lead_bucket: s.leadBucket,
      cau_noi: s.cauNoi,
      pheo_buoc: s.pheuBuoc,
      ...patch,
    };
  }

  function commitApplied(patch = {}) {
    setApplied((prev) => {
      const next = { ...prev, ...patch };
      if (next.from && next.to) saveRange(next.from, next.to);
      return next;
    });
  }

  /** Click chart/legend → lọc toàn trang (toggle lại = bỏ lọc). */
  const applyChartFilter = useCallback((patch) => {
    const s = stateRef.current;
    let nextFrom = s.from;
    let nextTo = s.to;
    let nextKho = s.kho;
    let nextPk = s.phanKhuc;
    let nextNhom = s.phanNhom;
    let nextMa = s.maCuMoi;
    let nextSpu = s.spu;
    let nextFlag = s.flagEta;
    let nextTrangThai = s.trangThai;
    let nextTuoiCho = s.tuoiCho;
    let nextLead = s.leadBucket;
    let nextCau = s.cauNoi;
    let nextBuoc = s.pheuBuoc;
    let nextBackup = s.rangeBackup;
    let changed = false;

    const clearSlices = () => {
      nextTuoiCho = 'All';
      nextLead = 'All';
      nextCau = 'All';
      nextBuoc = 'All';
    };
    const toggleSlice = (cur, v) => (cur === v ? 'All' : v);

    for (const [key, raw] of Object.entries(patch || {})) {
      if (raw == null || raw === '') continue;
      if (key === 'kho') {
        const v = toFullKho(raw);
        nextKho = s.kho === v ? 'All' : v;
        changed = true;
        continue;
      }
      if (key === 'day') {
        const day = String(raw).slice(0, 10);
        if (s.from === day && s.to === day) {
          if (s.rangeBackup) {
            nextFrom = s.rangeBackup.from;
            nextTo = s.rangeBackup.to;
            nextBackup = null;
          }
        } else {
          nextBackup = s.rangeBackup || { from: s.from, to: s.to };
          nextFrom = day;
          nextTo = day;
        }
        changed = true;
        continue;
      }
      if (key === 'phan_khuc') {
        const v = String(raw);
        nextPk = s.phanKhuc === v ? 'All' : v;
        changed = true;
        continue;
      }
      if (key === 'phan_nhom') {
        const v = String(raw);
        nextNhom = s.phanNhom === v ? 'All' : v;
        changed = true;
        continue;
      }
      if (key === 'ma_cu_moi') {
        const v = String(raw);
        nextMa = s.maCuMoi === v ? 'All' : v;
        changed = true;
        continue;
      }
      if (key === 'spu') {
        const v = String(raw).trim().toUpperCase();
        nextSpu = s.spu === v ? 'All' : v;
        changed = true;
        continue;
      }
      if (key === 'flag_eta') {
        const v = String(raw);
        nextFlag = s.flagEta === v ? 'All' : v;
        changed = true;
        continue;
      }
      if (key === 'trang_thai') {
        const v = String(raw);
        nextTrangThai = s.trangThai === v ? 'All' : v;
        changed = true;
        continue;
      }
      if (key === 'tuoi_cho') {
        const v = String(raw);
        const next = toggleSlice(s.tuoiCho, v);
        clearSlices();
        nextTuoiCho = next;
        changed = true;
        continue;
      }
      if (key === 'lead_bucket') {
        const v = String(raw);
        const next = toggleSlice(s.leadBucket, v);
        clearSlices();
        nextLead = next;
        changed = true;
        continue;
      }
      if (key === 'cau_noi') {
        const v = String(raw);
        const next = toggleSlice(s.cauNoi, v);
        clearSlices();
        nextCau = next;
        changed = true;
        continue;
      }
      if (key === 'pheu_buoc') {
        const v = String(raw);
        const next = toggleSlice(s.pheuBuoc, v);
        clearSlices();
        nextBuoc = next;
        changed = true;
      }
    }
    if (!changed) return;

    setFrom(nextFrom);
    setTo(nextTo);
    setKho(nextKho);
    setPhanKhuc(nextPk);
    setPhanNhom(nextNhom);
    setMaCuMoi(nextMa);
    setSpu(nextSpu);
    setSpuInput(nextSpu === 'All' ? '' : nextSpu);
    setFlagEta(nextFlag);
    setTrangThai(nextTrangThai);
    setTuoiCho(nextTuoiCho);
    setLeadBucket(nextLead);
    setCauNoi(nextCau);
    setPheuBuoc(nextBuoc);
    setRangeBackup(nextBackup);
    clearTimeout(debounceRef.current);
    setApplied({
      from: nextFrom,
      to: nextTo,
      kho: nextKho,
      phan_khuc: nextPk,
      phan_nhom: nextNhom,
      ma_cu_moi: nextMa,
      spu: nextSpu,
      ngay_snapshot: s.ngaySnapshot,
      trang_thai_day: s.trangThaiDay,
      flag_eta: nextFlag,
      trang_thai: nextTrangThai,
      tuoi_cho: nextTuoiCho,
      lead_bucket: nextLead,
      cau_noi: nextCau,
      pheo_buoc: nextBuoc,
    });
  }, []);

  // Cross-filter đúng: tích luỹ patch (không mất lần bấm trước khi debounce fire),
  // merge vào applied theo prev (không đọc stateRef cũ).
  function applyPatchNow(patch) {
    clearTimeout(debounceRef.current);
    const merged = { ...pendingPatchRef.current, ...patch };
    pendingPatchRef.current = {};
    commitApplied(merged);
  }

  function applyPatchSoon(patch) {
    pendingPatchRef.current = { ...pendingPatchRef.current, ...patch };
    clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      const merged = pendingPatchRef.current;
      pendingPatchRef.current = {};
      commitApplied(merged);
    }, 180);
  }

  function applyNow(next) {
    clearTimeout(debounceRef.current);
    if (next?.from && next?.to) saveRange(next.from, next.to);
    setApplied(next);
  }

  function applySoon(next) {
    clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      if (next?.from && next?.to) saveRange(next.from, next.to);
      setApplied(next);
    }, 180);
  }

  function applySpu(raw) {
    const q = String(raw ?? spuInput ?? '')
      .trim()
      .toUpperCase();
    setSpu(q || 'All');
    setSpuInput(q);
    applyPatchSoon({ spu: q || 'All' });
    if (window.matchMedia('(max-width: 900px)').matches) setFiltersOpen(false);
  }

  function onSpuChange(value) {
    setSpuInput(value);
    clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => applySpu(value), 320);
  }

  function setKhoNow(next) {
    setKho(next);
    applyPatchNow({ kho: next });
  }

  function setPkNow(next) {
    setPhanKhuc(next);
    applyPatchNow({ phan_khuc: next });
  }

  function setNhomNow(next) {
    setPhanNhom(next);
    applyPatchNow({ phan_nhom: next });
  }

  function setMaNow(next) {
    setMaCuMoi(next);
    applyPatchNow({ ma_cu_moi: next });
  }

  function setSnapNow(next) {
    setNgaySnapshot(next);
    applyPatchNow({ ngay_snapshot: next });
  }

  function setDayStatusNow(next) {
    setTrangThaiDay(next);
    applyPatchNow({ trang_thai_day: next });
  }

  // Prop ổn định cho các trang (memo) — không để mỗi lần gõ / mở menu ở App vẽ lại cả trang.
  const latestRef = useRef({});
  latestRef.current = { setSnapNow, setDayStatusNow, applyPatchNow };
  const onSnapChangeStable = useCallback((v) => latestRef.current.setSnapNow(v), []);
  const onStatusChangeStable = useCallback((v) => latestRef.current.setDayStatusNow(v), []);
  const openHangDangVeQuaHan = useCallback(() => {
    latestRef.current.applyPatchNow({ flag_eta: 'Quá hạn' });
    setPage('hang-dang-ve');
  }, []);

  /** «Xem chi tiết trên dash» trong báo cáo ngày, báo cáo tuần: mở Tổng quan đúng khoảng ngày đó, bỏ các bộ lọc khác để số khớp báo cáo. */
  function openReportOnDash({ from: fromDay, to: toDay }) {
    setKho('All');
    setPhanKhuc('All');
    setPhanNhom('All');
    setMaCuMoi('All');
    setSpu('All');
    setSpuInput('');
    setRangeBackup(null);
    applyPatchNow({ kho: 'All', phan_khuc: 'All', phan_nhom: 'All', ma_cu_moi: 'All', spu: 'All' });
    commitDateRange(fromDay, toDay);
    setPage('overview');
  }

  function clearChip(key) {
    if (key === 'day' && rangeBackup) {
      setFrom(rangeBackup.from);
      setTo(rangeBackup.to);
      setRangeBackup(null);
      applyPatchNow({ from: rangeBackup.from, to: rangeBackup.to });
      return;
    }
    if (key === 'kho') {
      setKho('All');
      applyPatchNow({ kho: 'All' });
    } else if (key === 'phan_khuc') {
      setPhanKhuc('All');
      applyPatchNow({ phan_khuc: 'All' });
    } else if (key === 'phan_nhom') {
      setPhanNhom('All');
      applyPatchNow({ phan_nhom: 'All' });
    } else if (key === 'ma_cu_moi') {
      setMaCuMoi('All');
      applyPatchNow({ ma_cu_moi: 'All' });
    } else if (key === 'spu') {
      setSpu('All');
      setSpuInput('');
      applyPatchNow({ spu: 'All' });
    } else if (key === 'flag_eta') {
      setFlagEta('All');
      applyPatchNow({ flag_eta: 'All' });
    } else if (key === 'trang_thai') {
      setTrangThai('All');
      applyPatchNow({ trang_thai: 'All' });
    } else if (key === 'tuoi_cho') {
      setTuoiCho('All');
      applyPatchNow({ tuoi_cho: 'All' });
    } else if (key === 'lead_bucket') {
      setLeadBucket('All');
      applyPatchNow({ lead_bucket: 'All' });
    } else if (key === 'cau_noi') {
      setCauNoi('All');
      applyPatchNow({ cau_noi: 'All' });
    } else if (key === 'pheu_buoc') {
      setPheuBuoc('All');
      applyPatchNow({ pheo_buoc: 'All' });
    } else if (key === 'all') {
      const restore = rangeBackup;
      setKho('All');
      setPhanKhuc('All');
      setPhanNhom('All');
      setMaCuMoi('All');
      setSpu('All');
      setSpuInput('');
      setFlagEta('All');
      setTrangThai('All');
      setTuoiCho('All');
      setLeadBucket('All');
      setCauNoi('All');
      setPheuBuoc('All');
      if (restore) {
        setFrom(restore.from);
        setTo(restore.to);
        setRangeBackup(null);
      }
      applyPatchNow({
        kho: 'All',
        phan_khuc: 'All',
        phan_nhom: 'All',
        ma_cu_moi: 'All',
        spu: 'All',
        flag_eta: 'All',
        trang_thai: 'All',
        tuoi_cho: 'All',
        lead_bucket: 'All',
        cau_noi: 'All',
        pheo_buoc: 'All',
        ...(restore ? { from: restore.from, to: restore.to } : {}),
      });
    }
  }

  const TUOI_CHO_LABEL = {
    '0-3': '0–3 ngày',
    '4-7': '4–7 ngày',
    '8-14': '8–14 ngày',
    '15-30': '15–30 ngày',
    '>30': '>30 ngày',
  };
  const CAU_NOI_LABEL = {
    xuat_trong_ky: 'Xuất trong kỳ',
    xuat_truoc_tc_trong_ky: 'Xuất trước · TC trong kỳ',
    xuat_trong_ky_chua_tc: 'Xuất trong kỳ · chưa TC',
    tc_trong_ky: 'TC trong kỳ',
  };
  const BUOC_LABEL = { chot: 'Chốt', xuat: 'Xuất', thanh_cong: 'Thành công' };
  const chips = [];
  if (applied.kho !== 'All') {
    const tenKhoChip = (id) =>
      id === 'KHO NHẬT BẢN'
        ? 'Nhật có VAT'
        : id === 'KHO NHẬT BẢN KHÔNG VAT'
          ? 'Nhật không VAT'
          : id === 'KHO THÁI LAN'
            ? 'Thái'
            : id === 'KHO MỸ'
              ? 'Mỹ'
              : id.replace('KHO ', '');
    const khoChip = applied.kho.split('|').map(tenKhoChip).join(' + ');
    chips.push({ key: 'kho', label: `Kho: ${khoChip}` });
  }
  if (applied.phan_khuc !== 'All') chips.push({ key: 'phan_khuc', label: `PK: ${applied.phan_khuc.split('|').join(' + ')}` });
  if (applied.phan_nhom !== 'All') chips.push({ key: 'phan_nhom', label: `Nhóm: ${applied.phan_nhom.split('|').join(' + ')}` });
  if (applied.ma_cu_moi !== 'All') chips.push({ key: 'ma_cu_moi', label: applied.ma_cu_moi });
  if (applied.flag_eta !== 'All') chips.push({ key: 'flag_eta', label: `ETA: ${applied.flag_eta}` });
  if (applied.trang_thai && applied.trang_thai !== 'All') {
    chips.push({ key: 'trang_thai', label: `TT: ${applied.trang_thai}` });
  }
  if (applied.tuoi_cho && applied.tuoi_cho !== 'All') {
    chips.push({
      key: 'tuoi_cho',
      label: `Tuổi chờ: ${TUOI_CHO_LABEL[applied.tuoi_cho] || applied.tuoi_cho}`,
    });
  }
  if (applied.lead_bucket && applied.lead_bucket !== 'All') {
    chips.push({ key: 'lead_bucket', label: `Lead: ${applied.lead_bucket} ngày` });
  }
  if (applied.cau_noi && applied.cau_noi !== 'All') {
    chips.push({ key: 'cau_noi', label: `Cầu nối: ${CAU_NOI_LABEL[applied.cau_noi] || applied.cau_noi}` });
  }
  if (applied.pheu_buoc && applied.pheu_buoc !== 'All') {
    chips.push({ key: 'pheu_buoc', label: `Bước: ${BUOC_LABEL[applied.pheu_buoc] || applied.pheu_buoc}` });
  }
  if (applied.spu !== 'All') chips.push({ key: 'spu', label: `SPU: ${applied.spu}` });
  if (rangeBackup && applied.from === applied.to) {
    chips.push({ key: 'day', label: `Ngày: ${applied.from}` });
  }

  if (!authReady) {
    return (
      <div className="login-page">
        <div className="login-card">Đang tải…</div>
      </div>
    );
  }

  if (!user) {
    return (
      <Login
        onSuccess={(u) => {
          clearApiCache({ persisted: true });
          setUser(u);
        }}
      />
    );
  }

  return (
    <ChartFilterContext.Provider value={applyChartFilter}>
    <div className={`app-shell${navOpen ? ' nav-open' : ''}`}>
      <button
        type="button"
        className="nav-backdrop"
        aria-label="Đóng menu"
        tabIndex={navOpen ? 0 : -1}
        onClick={() => setNavOpen(false)}
      />
      <aside className={`sidebar${navOpen ? ' is-open' : ''}`} id="appSidebar">
        <div className="brand">
          <div className="brand-hero">
            <span className="brand-text">VCB BI</span>
            <img src={logoVcb} alt="Viễn Chí Bảo" className="brand-logo" />
          </div>
          {user && user.projects && user.projects.length > 1 ? (
            <div className="project-switch" role="tablist" aria-label="Chọn dự án">
              {user.projects.map((p) => (
                <button
                  key={p}
                  type="button"
                  role="tab"
                  aria-selected={project === p}
                  className={`project-btn${project === p ? ' is-active' : ''}`}
                  onClick={() => setCurrentProject(p)}
                >
                  {TEN_THI_TRUONG[p] || p}
                </button>
              ))}
            </div>
          ) : user && user.projects && user.projects.length === 1 ? (
            <div className="project-switch">
              <span className="project-btn is-active" aria-current="true">
                {TEN_THI_TRUONG[user.projects[0]] || user.projects[0]}
              </span>
            </div>
          ) : null}
        </div>
        <nav className="nav">
          {navGroups.map((g) => {
            const open = openNavGroups.includes(g.title);
            const hasActive = g.items.some((p) => p.id === page);
            return (
              <div className={`nav-group${open ? ' is-open' : ''}${hasActive ? ' has-active' : ''}`} key={g.title}>
                <button
                  type="button"
                  className={`nav-group-btn${open || hasActive ? ' on' : ''}`}
                  aria-expanded={open}
                  title="Đúp chuột: mở/đóng cả 3 nhóm"
                  onClick={() => {
                    clearTimeout(navClickTimer.current);
                    navClickTimer.current = setTimeout(() => {
                      setOpenNavGroups((cur) =>
                        cur.includes(g.title) ? cur.filter((t) => t !== g.title) : [...cur, g.title]
                      );
                    }, 220);
                  }}
                  onDoubleClick={() => {
                    clearTimeout(navClickTimer.current);
                    setOpenNavGroups((cur) => {
                      const allOpen = allNavTitles.every((t) => cur.includes(t));
                      return allOpen ? [] : [...allNavTitles];
                    });
                  }}
                >
                  <span className="nav-group-ico">{GROUP_ICON[g.title] || null}</span>
                  <span className="nav-group-label">
                    <span className="nav-full">{g.title}</span>
                    <span className="nav-short">{g.title.split(' ')[0]}</span>
                  </span>
                  <span className={`nav-chevron${open ? ' open' : ''}`} aria-hidden>
                    ▾
                  </span>
                </button>
                {open ? (
                  <div className="nav-sub">
                    {g.items.map((p) => (
                      <a
                        key={p.id}
                        href={`#${p.id}`}
                        className={page === p.id ? 'active' : ''}
                        onMouseEnter={() => prefetchPage(p.id)}
                        onFocus={() => prefetchPage(p.id)}
                        onClick={(e) => {
                          e.preventDefault();
                          setPage(p.id);
                          setNavOpen(false);
                          setFiltersOpen(false);
                        }}
                      >
                        <span className="nav-full">{(project === 'global' && p.labelGlobal) || p.label}</span>
                        <span className="nav-short">{p.short || p.label}</span>
                      </a>
                    ))}
                  </div>
                ) : null}
              </div>
            );
          })}
        </nav>
        <div className="user-box">
          <div>{user?.name || user?.username || 'User'}</div>
          <div className="muted" style={{ color: '#cbd5e1' }}>
            {user?.username || user?.email || 'Nội bộ'}
          </div>
          <button type="button" className="logout" onClick={logout}>
            Đăng xuất
          </button>
        </div>
      </aside>
      <main className="main" key={project}>
        <div className={`topbar${!meta.title && !meta.note ? ' topbar-filters-only' : ''}`}>
          <button
            type="button"
            className="btn ghost nav-toggle"
            aria-expanded={navOpen}
            aria-controls="appSidebar"
            aria-label={navOpen ? 'Đóng menu' : 'Mở menu'}
            onClick={() => setNavOpen((v) => !v)}
          >
            <span className="toggle-ico" aria-hidden>
              {navOpen ? '✕' : '☰'}
            </span>
            <span className="toggle-txt">Menu</span>
          </button>
          {meta.title || meta.note ? (
            <div className="topbar-title">
              {meta.title ? <h1>{(project === 'global' && meta.labelGlobal) || meta.title}</h1> : null}
              <p className="page-note" hidden={!meta.note}>
                {meta.note || ''}
              </p>
            </div>
          ) : null}
          <button
            type="button"
            className={`btn ghost filter-toggle${filtersOpen ? ' is-on' : ''}`}
            aria-expanded={filtersOpen}
            aria-label={filtersOpen ? 'Ẩn bộ lọc' : 'Hiện bộ lọc'}
            onClick={() => setFiltersOpen((v) => !v)}
          >
            <span className="toggle-ico" aria-hidden>
              ⌕
            </span>
            <span className="toggle-txt">{filtersOpen ? 'Ẩn lọc' : 'Bộ lọc'}</span>
          </button>
          <NotificationBell user={user} onOpenDash={openReportOnDash} />
          <div className={`filters ${filtersOpen ? 'is-open' : ''}`} id="filtersPanel">
            {page === 'pheu-doanh-thu' ? (
              <div className="field field-do-theo">
                <span>Cách tính</span>
                <div className="seg">
                  <button
                    type="button"
                    className={`seg-btn ${doTheo === 'phat_sinh' ? 'on' : ''}`}
                    onClick={() => setDoTheo('phat_sinh')}
                  >
                    Theo ngày phát sinh
                  </button>
                  <button
                    type="button"
                    className={`seg-btn ${doTheo === 'nhom_don' ? 'on' : ''}`}
                    onClick={() => setDoTheo('nhom_don')}
                  >
                    Theo nhóm đơn
                  </button>
                </div>
              </div>
            ) : null}
            <DateRangeField
              from={from}
              to={to}
              bounds={dateBounds}
              onApply={commitDateRange}
            />
            <label className="field">
              Mã cũ / mới
              <select value={maCuMoi} onChange={(e) => setMaNow(e.target.value)}>
                <option value="All">Tất cả</option>
                <option value="Mã cũ">Mã cũ</option>
                <option value="Mã mới">Mã mới</option>
              </select>
            </label>
            {(() => {
              const khoList = (filterOpts.kho && filterOpts.kho.length)
                ? filterOpts.kho
                : KHOS.slice(1).map((k) => k.id);
              const labelFor = (id) =>
                id === 'KHO NHẬT BẢN' ? 'Nhật có VAT'
                : id === 'KHO NHẬT BẢN KHÔNG VAT' ? 'Nhật không VAT'
                : id === 'KHO THÁI LAN' ? 'Thái'
                : id === 'KHO MỸ' ? 'Mỹ'
                : id;
              if (project !== 'global' && khoList.length <= 2) {
                const opts = [{ id: 'All', label: 'Tất cả' }, ...khoList.map((id) => ({ id, label: labelFor(id) }))];
                return (
                  <div className="field field-kho">
                    <span>Kho</span>
                    <div className="seg">
                      {opts.map((k) => (
                        <button
                          key={k.id}
                          type="button"
                          className={`seg-btn ${kho === k.id ? 'on' : ''}`}
                          onClick={() => setKhoNow(k.id)}
                        >
                          {k.label}
                        </button>
                      ))}
                    </div>
                  </div>
                );
              }
              return <KhoChon value={kho} khoList={khoList} labelFor={labelFor} onChange={setKhoNow} />;
            })()}
            <KhoChon ten="Phân khúc" value={phanKhuc} khoList={filterOpts.phan_khuc || []} onChange={setPkNow} />
            <KhoChon ten="Phân nhóm" value={phanNhom} khoList={filterOpts.phan_nhom || []} onChange={setNhomNow} />
            <label className="field field-spu-search">
              Tìm SPU
              <input
                type="search"
                value={spuInput}
                placeholder="B0049"
                autoComplete="off"
                onChange={(e) => onSpuChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') applySpu(e.currentTarget.value);
                }}
              />
            </label>
          </div>
        </div>

        {chips.length ? (
          <div className="chart-filter-bar">
            <span className="muted">Lọc đang áp dụng</span>
            {chips.map((c) => (
              <button key={c.key} type="button" className="chip" onClick={() => clearChip(c.key)}>
                {c.label} ×
              </button>
            ))}
            <button type="button" className="chip chip-clear" onClick={() => clearChip('all')}>
              Xóa lọc
            </button>
          </div>
        ) : null}

        <div className="content">
          {!rangeReady ? (
            <PageLoading />
          ) : (
            <Suspense fallback={<PageLoading />}>
              {page === 'overview' ? (
                <Overview
                  filters={filters}
                  onOpenHangDangVeQuaHan={openHangDangVeQuaHan}
                />
              ) : null}
              {page === 'hanh-dong' ? (
                <HanhDong filters={filters} project={project} />
              ) : null}
              {page === 'phan-tich-dt' ? <PhanTichDt filters={filters} project={project} /> : null}
              {page === 'pheu-doanh-thu' ? <PheuDoanhThu filters={filters} doTheo={doTheo} /> : null}
              {page === 'san-pham' ? <SanPham filters={filters} project={project} /> : null}
              {page === 'ton-kho' ? <TonKho filters={filters} /> : null}
              {page === 'day-ton-xau' ? (
                <DayTonXau
                  filters={filters}
                  project={project}
                  onSnapChange={onSnapChangeStable}
                  onStatusChange={onStatusChangeStable}
                />
              ) : null}
              {page === 'hang-dang-ve' ? <HangDangVe filters={filters} /> : null}
              {page === 'du-kien-nhap' ? <DuKienNhap filters={filters} /> : null}
              {page === 'dvkd' ? <DonViKinhDoanh filters={filters} projects={user?.projects} /> : null}
            </Suspense>
          )}
        </div>
      </main>
    </div>
    </ChartFilterContext.Provider>
  );
}
