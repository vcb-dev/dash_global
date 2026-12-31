import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { fmt } from '../lib/format';

const RONG = 340;
const ngan = (ymd) => String(ymd || '').split('-').reverse().slice(0, 2).join('/');

const Icon = ({ children }) => (
  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    {children}
  </svg>
);

/** Dấu ? cạnh chữ «Mã win»: rê chuột, chạm hoặc bấm để xem điều kiện. Số lấy từ máy chủ nên luôn đúng với điều kiện đang dùng. */
export default function DieuKienWin({ win: w }) {
  const [o, setO] = useState(null); // vị trí bảng khi đang mở
  const [ghim, setGhim] = useState(false); // đã bấm: rời chuột không tự đóng
  const nut = useRef(null);
  const bang = useRef(null);

  const mo = () => {
    const r = nut.current.getBoundingClientRect();
    const rong = document.documentElement.clientWidth;
    const width = Math.min(RONG, rong - 16);
    setO({ top: r.bottom + 8, left: Math.max(8, Math.min(r.left - 16, rong - width - 8)), width });
  };
  const dong = () => {
    setO(null);
    setGhim(false);
  };

  useEffect(() => {
    if (!o) return undefined;
    const ngoai = (e) => {
      if (!nut.current?.contains(e.target) && !bang.current?.contains(e.target)) dong();
    };
    const phim = (e) => e.key === 'Escape' && dong();
    document.addEventListener('pointerdown', ngoai);
    document.addEventListener('keydown', phim);
    window.addEventListener('scroll', dong, true);
    return () => {
      document.removeEventListener('pointerdown', ngoai);
      document.removeEventListener('keydown', phim);
      window.removeEventListener('scroll', dong, true);
    };
  }, [o]);

  if (!w) return null;
  const muc = [
    {
      ten: 'Win Traffic',
      icon: <Icon><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z" /><circle cx="12" cy="12" r="3" /></Icon>,
      nhan: 'Lượt xem',
      so: w.muc_view,
      ky: `Video đăng trong 3 ngày (${ngan(w.view_tu)}–${ngan(w.den)}), cộng mọi page`,
    },
    {
      ten: 'Win Bán',
      icon: <Icon><path d="M6 8h12l1 12H5L6 8Z" /><path d="M9 8a3 3 0 0 1 6 0" /></Icon>,
      nhan: 'Số lượng bán thuần',
      so: w.muc_ban,
      ky: `Bán trong 7 ngày (${ngan(w.ban_tu)}–${ngan(w.den)}), đã trừ đơn hủy và hoàn`,
    },
  ];

  return (
    <>
      <button
        type="button"
        ref={nut}
        className="dk-win-nut"
        aria-label="Điều kiện mã win"
        aria-expanded={!!o}
        onPointerEnter={(e) => e.pointerType === 'mouse' && !o && mo()}
        onPointerLeave={(e) => e.pointerType === 'mouse' && !ghim && dong()}
        onClick={() => {
          if (o && ghim) return dong();
          if (!o) mo();
          return setGhim(true);
        }}
      >
        ?
      </button>
      {o
        ? createPortal(
            <div ref={bang} className="dk-win" style={o} role="note" aria-label="Điều kiện mã win">
              <h3>Điều kiện mã win</h3>
              {muc.map((m) => (
                <section key={m.ten}>
                  <span className="dk-win-icon">{m.icon}</span>
                  <div>
                    <strong>{m.ten}</strong>
                    <p className="dk-win-muc">
                      <span>{m.nhan}</span>
                      <b>≥ {fmt.num(m.so)}</b>
                    </p>
                    <p className="dk-win-ky">{m.ky}</p>
                  </div>
                </section>
              ))}
              <p className="dk-win-chan">Đạt một trong hai là mã win.</p>
            </div>,
            document.body
          )
        : null}
    </>
  );
}
