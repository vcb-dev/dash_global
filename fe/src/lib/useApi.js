import { useEffect, useRef, useState } from 'react';
import { api, filtersKey, getCurrentProject, peekApi } from './api';

export function useApi(path, filters, opts = {}) {
  const key = `${path}?${filtersKey(filters)}|project=${getCurrentProject()}|skip=${opts.skipCache ? 1 : 0}${opts.tat ? '|tat' : ''}`;
  const [data, setData] = useState(() => (!opts.skipCache ? peekApi(path, filters) : null));
  const [error, setError] = useState('');
  const dataKey = useRef(data == null ? '' : key); // số đang hiện là của bộ lọc nào
  const [loading, setLoading] = useState(() => data == null);

  useEffect(() => {
    if (opts.tat) {
      setData(null);
      setLoading(false);
      return undefined;
    }
    const ac = new AbortController();
    let live = true;
    const timers = [];
    const hit = !opts.skipCache ? peekApi(path, filters) : null;
    if (hit) {
      dataKey.current = key;
      setData(hit);
      setLoading(false);
    } else {
      setLoading(true);
    }
    setError('');
    api(path, filters, { signal: ac.signal, skipCache: !!opts.skipCache })
      .then((d) => {
        if (!live) return;
        dataKey.current = key;
        setData(d);
        setError('');
        const stamp = Number(d?._cached_at) || 0;
        const stale = !!(d && d.__stale);
        if (stale || d?._refreshing) {
          // Server đang tính bản mới: hỏi lại tối đa 3 lần; dừng khi có bản mới. Bản trùng stamp thì không setData (tránh vẽ lại cả trang).
          const delays = [4000, 10000, 30000];
          const poll = (i) => {
            if (i >= delays.length || !live) return;
            timers.push(setTimeout(() => {
              api(path, filters, { skipCache: true })
                .then((n) => {
                  if (!live || !n) return;
                  if (Number(n._cached_at) !== stamp || (stale && !n.__stale)) setData(n);
                  else poll(i + 1);
                })
                .catch(() => {});
            }, delays[i]));
          };
          poll(0);
        }
      })
      .catch((e) => {
        if (!live || e.name === 'AbortError') return;
        // Không lấy được số của bộ lọc mới thì báo lỗi, không để lại số của bộ lọc cũ (dễ đọc nhầm tháng).
        if (dataKey.current !== key) {
          dataKey.current = '';
          setData(null);
        }
        setError(e instanceof TypeError ? 'Không kết nối được máy chủ nên chưa có số cho bộ lọc này. Đợi một chút rồi tải lại trang.' : String(e.message || e));
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
      timers.forEach(clearTimeout);
      ac.abort();
    };
  }, [key]);

  const refreshing = loading && data != null;
  return { data, error, loading, refreshing };
}