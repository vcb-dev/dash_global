import { useEffect, useState } from 'react';

const BASE = (typeof import.meta !== 'undefined' && import.meta.env?.VITE_SMARTBI_URL) || 'http://localhost:3860';

export function useSmartbi(endpoint, params, enabled = true) {
  const [state, setState] = useState({ data: null, error: null, loading: true });

  useEffect(() => {
    if (!enabled) { setState({ data: null, error: null, loading: false }); return; }
    let aborted = false;
    setState((s) => ({ ...s, loading: true, error: null }));
    const qs = new URLSearchParams();
    Object.entries(params || {}).forEach(([k, v]) => { if (v != null && v !== '') qs.set(k, v); });
    fetch(`${BASE}${endpoint}?${qs.toString()}`)
      .then((r) => r.ok ? r.json() : Promise.reject(new Error(`SmartBI ${r.status}`)))
      .then((j) => { if (!aborted) setState({ data: j, error: null, loading: false }); })
      .catch((e) => { if (!aborted) setState({ data: null, error: e.message || 'offline', loading: false }); });
    return () => { aborted = true; };
  }, [endpoint, JSON.stringify(params), enabled]);

  return state;
}
