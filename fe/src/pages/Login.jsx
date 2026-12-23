import { useState } from 'react';
import { apiOrigin, getJson } from '../lib/api';
import logoVcb from '../assets/logo-vcb.png';

export default function Login({ onSuccess }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await fetch(`${apiOrigin()}/auth/login`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: username.trim(), password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || 'Đăng nhập thất bại');
        return;
      }
      const me = await getJson('/api/me').catch(() => null);
      if (!me?.authenticated) {
        setError(
          'Đăng nhập OK nhưng trình duyệt không lưu phiên (thường gặp Safari). Dùng bản web mới nhất hoặc Chrome.'
        );
        return;
      }
      onSuccess?.(me.user || data.user);
    } catch {
      setError('Không kết nối được máy chủ');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="login-page">
      <form className="login-card" onSubmit={submit}>
        <div className="brand-hero">
          <span className="brand-text">VCB BI</span>
          <img src={logoVcb} alt="Viễn Chí Bảo" className="brand-logo" />
        </div>
        <h1>Đăng nhập</h1>
        <p className="login-sub">Nhập tài khoản để vào dashboard</p>

        <label className="field">
          Tài khoản
          <input
            autoFocus
            autoComplete="username"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="username"
            required
          />
        </label>

        <label className="field">
          Mật khẩu
          <div className="login-pass-wrap">
            <input
              type={showPassword ? 'text' : 'password'}
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              required
            />
            <button
              type="button"
              className="login-pass-toggle"
              aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
              aria-pressed={showPassword}
              onClick={() => setShowPassword((v) => !v)}
            >
              {showPassword ? (
                <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
                  <path d="M3 3l18 18" />
                  <path d="M10.6 10.6a2 2 0 0 0 2.8 2.8" />
                  <path d="M9.9 5.1A10.4 10.4 0 0 1 12 5c5 0 9.3 3.1 11 7.5a12.3 12.3 0 0 1-4.2 5.1" />
                  <path d="M6.7 6.7A12.4 12.4 0 0 0 1 12.5C2.7 16.9 7 20 12 20a10.2 10.2 0 0 0 4.5-1" />
                </svg>
              ) : (
                <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
                  <path d="M1 12.5C2.7 8.1 7 5 12 5s9.3 3.1 11 7.5c-1.7 4.4-6 7.5-11 7.5S2.7 16.9 1 12.5z" />
                  <circle cx="12" cy="12.5" r="3" />
                </svg>
              )}
            </button>
          </div>
        </label>

        {error ? <div className="login-error">{error}</div> : null}

        <button className="btn login-btn" type="submit" disabled={loading}>
          {loading ? 'Đang đăng nhập…' : 'Đăng nhập'}
        </button>
      </form>
    </div>
  );
}
