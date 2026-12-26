import { useEffect, useRef, useState } from 'react';

const nguyen = (v) => v;

/** Ô lọc tích được nhiều mục (Kho, Phân khúc, Phân nhóm). Giá trị: 'All' hoặc các mục nối bằng «|» theo thứ tự danh sách. */
export default function KhoChon({ ten = 'Kho', value, khoList, labelFor = nguyen, onChange }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const chon = !value || value === 'All' ? [] : value.split('|');

  useEffect(() => {
    if (!open) return undefined;
    const onDoc = (e) => {
      if (rootRef.current && !rootRef.current.contains(e.target)) setOpen(false);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const tich = (id) => {
    const next = khoList.filter((k) => (k === id ? !chon.includes(k) : chon.includes(k)));
    onChange(!next.length || next.length === khoList.length ? 'All' : next.join('|'));
  };
  const nhan = chon.length ? chon.map(labelFor).join(' + ') : 'Tất cả';

  return (
    <div className="field kho-chon" ref={rootRef}>
      <span>{ten}</span>
      <button type="button" className="kho-chon-nut" aria-expanded={open} title={nhan} onClick={() => setOpen((v) => !v)}>
        <span className="kho-chon-nhan">{nhan}</span>
        <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden>
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      {open ? (
        <div className="kho-chon-ds" role="group" aria-label={`Chọn ${ten.toLowerCase()}`}>
          <label>
            <input type="checkbox" checked={!chon.length} onChange={() => onChange('All')} />
            Tất cả
          </label>
          {khoList.map((id) => (
            <label key={id}>
              <input type="checkbox" checked={chon.includes(id)} onChange={() => tich(id)} />
              {labelFor(id)}
            </label>
          ))}
        </div>
      ) : null}
    </div>
  );
}
