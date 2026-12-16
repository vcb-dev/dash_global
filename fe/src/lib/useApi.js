import { useEffect, useState } from 'react';
import { api, filtersKey, getCurrentProject, peekApi } from './api';

export function useApi(path, filters, opts = {}) {
  const key = `${path}?${filtersKey(filters)}|project=${getCurrentProject()}|skip=${opts.skipCache ? 1 : 0}`;
  const cached = !opts.skipCache ? peekApi(path, filters) : null;
  const [data, setData] = useState(cached);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(!cached);

  useEffect(() => {
    const ac = new AbortController();
    let live = true;
    const hit = !opts.skipCache ? peekApi(path, filters) : null;
    if (hit) {
      setData(hit);
      setLoading(false);
    } else {
      setLoading(true);
    }
    setError('');
    api(path, filters, { signal: ac.signal, skipCache: !!opts.skipCache })
      .then((d) => {
        if (!live) return;
        setData(d);
        setError('');
      })
      .catch((e) => {
        if (!live || e.name === 'AbortError') return;
        setError(String(e.message || e));
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
      ac.abort();
    };
  }, [key]);

  const refreshing = loading && data != null;
  return { data, error, loading, refreshing };
}