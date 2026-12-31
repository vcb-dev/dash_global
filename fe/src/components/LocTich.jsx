import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

/** Bộ lọc tích chọn ở đầu cột, kiểu Google Sheet. muc: [{ id, ten, so }]; không tích mục nào là xem tất cả, tích nhiều mục là lấy mã thuộc một trong các mục. */
export default function LocTich({ ten, muc, chon, onChange }) {
  const [o, setO] = useState(null); // vị trí bảng chọn khi đang mở
  const nut = useRef(null);
  const bang = useRef(null);

  useEffect(() => {
    if (!o) return undefined;
    const dong = () => setO(null);
    // Điện thoại: thanh địa chỉ co giãn cũng báo resize, chỉ đóng khi đổi chiều ngang.
    const rong = window.innerWidth;
    const doiCo = () => window.innerWidth !== rong && dong();
    const ngoai = (e) => {
      if (!nut.current?.contains(e.target) && !bang.current?.contains(e.target)) dong();
    };
    const phim = (e) => {
      if (e.key !== 'Escape') return;
      dong();
      nut.current?.focus();
    };
    document.addEventListener('mousedown', ngoai);
    document.addEventListener('keydown', phim);
    window.addEventListener('scroll', dong, true);
    window.addEventListener('resize', doiCo);
    return () => {
      document.removeEventListener('mousedown', ngoai);
      document.removeEventListener('keydown', phim);
      window.removeEventListener('scroll', dong, true);
      window.removeEventListener('resize', doiCo);
    };
  }, [o]);

  const mo = () => {
    if (o) return setO(null);
    const r = nut.current.getBoundingClientRect();
    return setO({ top: r.bottom + 4, right: Math.max(8, document.documentElement.clientWidth - r.right) });
  };

  return (
    // Bảng chọn nằm trong ô tiêu đề có sắp xếp nên phải chặn click lan lên.
    <span onClick={(e) => e.stopPropagation()}>
      <button type="button" ref={nut} className="loc-tich-nut" aria-expanded={!!o} aria-pressed={chon.length > 0} aria-label={`Lọc cột ${ten}`} title={`Lọc cột ${ten}`} onClick={mo}>
        ▼
      </button>
      {o
        ? createPortal(
            <div ref={bang} className="loc-tich" style={o} role="group" aria-label={`Lọc cột ${ten}`}>
              {muc.map((m) => (
                <label key={m.id}>
                  <input
                    type="checkbox"
                    checked={chon.includes(m.id)}
                    onChange={() => onChange(chon.includes(m.id) ? chon.filter((x) => x !== m.id) : [...chon, m.id])}
                  />
                  <span>{m.ten}</span>
                  <span className="muted">{m.so}</span>
                </label>
              ))}
              <button type="button" className="linkish" disabled={!chon.length} onClick={() => onChange([])}>
                Bỏ lọc
              </button>
            </div>,
            document.body
          )
        : null}
    </span>
  );
}
