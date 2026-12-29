const API_BASE = String(import.meta.env.VITE_API_BASE || '').replace(/\/$/, '');
const memory = new Map();
const inflight = new Map();
const MEMORY_TTL_MS = 600_000;

const PROJECT_LS_KEY = 'dash.project';
const ALLOWED_PROJECTS = ['global', 'vietnam', 'do_da'];
let _currentProject = null;

export function getCurrentProject() {
  if (_currentProject) return _currentProject;
  try {
    const v = typeof window !== 'undefined' ? window.localStorage.getItem(PROJECT_LS_KEY) : null;
    if (v && ALLOWED_PROJECTS.includes(v)) _currentProject = v;
  } catch { /* ignore */ }
  return _currentProject || 'global';
}
export function setCurrentProject(p) {
  const next = ALLOWED_PROJECTS.includes(p) ? p : 'global';
  if (next === _currentProject) return;
  _currentProject = next;
  try { window.localStorage.setItem(PROJECT_LS_KEY, next); } catch { /* ignore */ }
  clearApiCache();
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('project:changed', { detail: next }));
  }
}

export function apiOrigin() {
  return API_BASE || window.location.origin;
}

function applyProject(u) {
  const p = getCurrentProject();
  if (p && !u.searchParams.has('project')) u.searchParams.set('project', p);
  return u;
}

export function filtersKey(filters = {}) {
  return [
    filters.from,
    filters.to,
    filters.kho,
    filters.phan_khuc,
    filters.phan_nhom,
    filters.ma_cu_moi,
    filters.spu,
    filters.ngay_snapshot,
    filters.trang_thai_day,
    filters.flag_eta,
    filters.trang_thai,
    filters.tuoi_cho,
    filters.lead_bucket,
    filters.cau_noi,
    filters.pheu_buoc,
    filters.do_theo,
    filters.bucket,
    filters.kh_key,
    filters.key,
  ].join('|');
}

const STORE_MAX = 36;

function rememberApi(url, json) {
  try {
    localStorage.setItem(`dash.api.${url}`, JSON.stringify(json));
    let idx = [];
    try { idx = JSON.parse(localStorage.getItem('dash.api.index') || '[]'); } catch { idx = []; }
    idx = idx.filter((x) => x !== url);
    idx.push(url);
    while (idx.length > STORE_MAX) {
      const old = idx.shift();
      localStorage.removeItem(`dash.api.${old}`);
      localStorage.removeItem(`dash.ov.${old}`);
    }
    localStorage.setItem('dash.api.index', JSON.stringify(idx));
  } catch {
    try {
      const idx = JSON.parse(localStorage.getItem('dash.api.index') || '[]');
      idx.splice(0, Math.ceil(idx.length / 2) || 1).forEach((old) => {
        localStorage.removeItem(`dash.api.${old}`);
        localStorage.removeItem(`dash.ov.${old}`);
      });
      localStorage.setItem('dash.api.index', JSON.stringify(idx));
    } catch { /* bộ nhớ trình duyệt đầy */ }
  }
}

function readStored(url) {
  try {
    const raw = localStorage.getItem(`dash.api.${url}`) || localStorage.getItem(`dash.ov.${url}`);
    if (!raw) return null;
    const json = JSON.parse(raw);
    return json && typeof json === 'object' ? json : null;
  } catch {
    return null;
  }
}

function bumpUnauthorized() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('auth:unauthorized'));
  }
}

export async function getJson(path, opts = {}) {
  // no-store: getJson chỉ dùng cho /api/me (kiểm tra đăng nhập) — không được
  // để trình duyệt trả bản cache cũ sau khi vừa login (gây lỗi "không lưu phiên").
  const res = await fetch(`${apiOrigin()}${path}`, { credentials: 'include', cache: 'no-store', signal: opts.signal });
  if (res.status === 401) {
    if (!String(path).includes('/api/me')) bumpUnauthorized();
    const err = new Error('unauthorized');
    err.code = 401;
    throw err;
  }
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

async function sendJson(method, path, body) {
  const res = await fetch(`${apiOrigin()}${path}`, {
    method,
    credentials: 'include',
    ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
  });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

export const postJson = (path, body) => sendJson('POST', path, body);
export const deleteJson = (path) => sendJson('DELETE', path);

export async function api(path, filters = {}, opts = {}) {
  const u = new URL(path, apiOrigin() + '/');
  if (filters.from) u.searchParams.set('from', filters.from);
  if (filters.to) u.searchParams.set('to', filters.to);
  if (filters.kho && filters.kho !== 'All') u.searchParams.set('kho', filters.kho);
  if (filters.phan_khuc && filters.phan_khuc !== 'All') u.searchParams.set('phan_khuc', filters.phan_khuc);
  if (filters.phan_nhom && filters.phan_nhom !== 'All') u.searchParams.set('phan_nhom', filters.phan_nhom);
  if (filters.ma_cu_moi && filters.ma_cu_moi !== 'All') u.searchParams.set('ma_cu_moi', filters.ma_cu_moi);
  if (filters.spu && filters.spu !== 'All') u.searchParams.set('spu', filters.spu);
  if (filters.ngay_snapshot) u.searchParams.set('ngay_snapshot', filters.ngay_snapshot);
  if (filters.trang_thai_day && filters.trang_thai_day !== 'All') {
    u.searchParams.set('trang_thai_day', filters.trang_thai_day);
  }
  if (filters.flag_eta && filters.flag_eta !== 'All') u.searchParams.set('flag_eta', filters.flag_eta);
  if (filters.trang_thai && filters.trang_thai !== 'All') u.searchParams.set('trang_thai', filters.trang_thai);
  if (filters.tuoi_cho && filters.tuoi_cho !== 'All') u.searchParams.set('tuoi_cho', filters.tuoi_cho);
  if (filters.lead_bucket && filters.lead_bucket !== 'All') {
    u.searchParams.set('lead_bucket', filters.lead_bucket);
  }
  if (filters.cau_noi && filters.cau_noi !== 'All') u.searchParams.set('cau_noi', filters.cau_noi);
  if (filters.pheu_buoc && filters.pheu_buoc !== 'All') u.searchParams.set('pheu_buoc', filters.pheu_buoc);
  if (filters.do_theo) u.searchParams.set('do_theo', filters.do_theo);
  if (filters.bucket) u.searchParams.set('bucket', filters.bucket);
  if (filters.kh_key) u.searchParams.set('kh_key', filters.kh_key);

  // Allow path already containing query (e.g. /api/spu-check?key=)
  if (path.includes('?')) {
    const [base, qs] = path.split('?');
    u.pathname = new URL(base, apiOrigin() + '/').pathname;
    new URLSearchParams(qs).forEach((v, k) => u.searchParams.set(k, v));
  }

  applyProject(u);
  const key = u.toString();
  if (!opts.skipCache && memory.has(key)) {
    const hit = memory.get(key);
    if (hit && Date.now() - hit.at < MEMORY_TTL_MS) return hit.value;
  }
  if (!opts.skipCache && inflight.has(key)) {
    return settleWithSignal(inflight.get(key), opts.signal);
  }

  // Không gắn AbortSignal vào fetch dùng chung — StrictMode/unmount abort
  // trước đây hủy luôn request → lần sau nhận promise đã abort → kẹt "Đang tải…".
  const req = (async () => {
    const retries = path === '/api/overview' || path === '/api/pheu-doanh-thu' ? 2 : 1;
    let res;
    for (let attempt = 0; attempt <= retries; attempt++) {
      res = await fetch(key, { credentials: 'include' });
      if (res.status === 401) {
        bumpUnauthorized();
        const err = new Error('unauthorized');
        err.code = 401;
        throw err;
      }
      if ((res.status === 502 || res.status === 503) && attempt < retries) {
        let waitMs = 8000;
        try {
          const body = await res.clone().json();
          if (body?.retry_after_sec) waitMs = Number(body.retry_after_sec) * 1000;
        } catch { /* ignore */ }
        await new Promise((r) => setTimeout(r, waitMs));
        continue;
      }
      break;
    }
    if (!res.ok) throw new Error(await res.text());
    const json = await res.json();
    memory.set(key, { at: Date.now(), value: json });
    if (memory.size > 40) memory.delete(memory.keys().next().value);
    // Ghi localStorage lúc rảnh — không tranh main thread với lần render đầu khi dữ liệu vừa về.
    const idle = (typeof window !== 'undefined' && window.requestIdleCallback) || ((f) => setTimeout(f, 300));
    idle(() => rememberApi(key, json));
    return json;
  })();

  if (!opts.skipCache) {
    inflight.set(key, req);
    req.finally(() => {
      if (inflight.get(key) === req) inflight.delete(key);
    });
  }
  return settleWithSignal(req, opts.signal);
}

function settleWithSignal(promise, signal) {
  if (!signal) return promise;
  if (signal.aborted) {
    const err = new Error('Aborted');
    err.name = 'AbortError';
    return Promise.reject(err);
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      const err = new Error('Aborted');
      err.name = 'AbortError';
      reject(err);
    };
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (v) => {
        signal.removeEventListener('abort', onAbort);
        resolve(v);
      },
      (e) => {
        signal.removeEventListener('abort', onAbort);
        reject(e);
      }
    );
  });
}

export function peekApi(path, filters = {}) {
  const u = new URL(path, apiOrigin() + '/');
  if (filters.from) u.searchParams.set('from', filters.from);
  if (filters.to) u.searchParams.set('to', filters.to);
  if (filters.kho && filters.kho !== 'All') u.searchParams.set('kho', filters.kho);
  if (filters.phan_khuc && filters.phan_khuc !== 'All') u.searchParams.set('phan_khuc', filters.phan_khuc);
  if (filters.phan_nhom && filters.phan_nhom !== 'All') u.searchParams.set('phan_nhom', filters.phan_nhom);
  if (filters.ma_cu_moi && filters.ma_cu_moi !== 'All') u.searchParams.set('ma_cu_moi', filters.ma_cu_moi);
  if (filters.spu && filters.spu !== 'All') u.searchParams.set('spu', filters.spu);
  if (filters.ngay_snapshot) u.searchParams.set('ngay_snapshot', filters.ngay_snapshot);
  if (filters.trang_thai_day && filters.trang_thai_day !== 'All') {
    u.searchParams.set('trang_thai_day', filters.trang_thai_day);
  }
  if (filters.flag_eta && filters.flag_eta !== 'All') u.searchParams.set('flag_eta', filters.flag_eta);
  if (filters.trang_thai && filters.trang_thai !== 'All') u.searchParams.set('trang_thai', filters.trang_thai);
  if (filters.tuoi_cho && filters.tuoi_cho !== 'All') u.searchParams.set('tuoi_cho', filters.tuoi_cho);
  if (filters.lead_bucket && filters.lead_bucket !== 'All') {
    u.searchParams.set('lead_bucket', filters.lead_bucket);
  }
  if (filters.cau_noi && filters.cau_noi !== 'All') u.searchParams.set('cau_noi', filters.cau_noi);
  if (filters.pheu_buoc && filters.pheu_buoc !== 'All') u.searchParams.set('pheu_buoc', filters.pheu_buoc);
  if (filters.do_theo) u.searchParams.set('do_theo', filters.do_theo);
  if (filters.bucket) u.searchParams.set('bucket', filters.bucket);
  if (filters.kh_key) u.searchParams.set('kh_key', filters.kh_key);
  if (filters.key) u.searchParams.set('key', filters.key);
  if (path.includes('?')) {
    const [base, qs] = path.split('?');
    u.pathname = new URL(base, apiOrigin() + '/').pathname;
    new URLSearchParams(qs).forEach((v, k) => u.searchParams.set(k, v));
  }
  applyProject(u);
  const url = u.toString();
  const hit = memory.get(url);
  if (hit && Date.now() - hit.at < MEMORY_TTL_MS) return hit.value;
  return readStored(url);
}

export function clearApiCache(opts = {}) {
  memory.clear();
  inflight.clear();
  if (!opts.persisted) return;
  try {
    const idx = JSON.parse(localStorage.getItem('dash.api.index') || '[]');
    idx.forEach((url) => {
      localStorage.removeItem(`dash.api.${url}`);
      localStorage.removeItem(`dash.ov.${url}`);
    });
    localStorage.removeItem('dash.api.index');
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k && (k.startsWith('dash.api.') || k.startsWith('dash.ov.'))) localStorage.removeItem(k);
    }
  } catch { /* ignore */ }
}
