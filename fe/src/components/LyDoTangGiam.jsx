import { useEffect, useRef } from 'react';
import { useApi } from '../lib/useApi';
import { fmt } from '../lib/format';

const ngay = (ymd) => String(ymd || '').split('-').reverse().slice(0, 2).join('/');

/** Chữ hiện trong cột: kỳ trước bán dưới 5 cái thì % không có nghĩa nên ghi số cái. */
export function chuTangGiam(x) {
  const n = x.sl - x.sl_truoc;
  if (x.sl_truoc < 5) return `${n > 0 ? '+' : ''}${fmt.num(n)} cái`;
  const p = Math.round(x.doi * 100) || 0;
  return `${p > 0 ? '+' : ''}${fmt.num(p)}%`;
}

const MUC = { Thái: 'thai', Nhật: 'nhat' };
const LECH = 0.2; // lệch từ 20% so với mức thường mới báo

/** Global: nước nào đang bán cao / thấp hơn mức thường so với giá Việt Nam. Kỳ này không bán thì xét giá kỳ trước. */
export function lechGia(sp, soGia) {
  const kq = { cao: [], thap: [] };
  const vn = soGia?.ben_kia?.[sp.spu_key]?.vn;
  if (!vn) return kq;
  for (const g of sp.gia_xem || []) {
    const muc = soGia.muc[MUC[g.ten]];
    const [gia, v] = g.nay ? [g.nay, vn[1]] : [g.truoc, vn[0]];
    if (!muc || !gia || !v?.khop) continue;
    const x = gia / v.gia / muc;
    if (x >= 1 + LECH) kq.cao.push(g.ten);
    else if (x <= 1 - LECH) kq.thap.push(g.ten);
  }
  return kq;
}

const Dong = ({ ten, o }) => (
  <tr>
    <td>{ten}</td>
    <td>{o[0]}</td>
    <td>{o[1]}</td>
  </tr>
);

/** Giá ở thị trường kia và tỷ lệ so với Việt Nam. Tài khoản chỉ xem một thị trường thì API chặn, không hiện phần này. */
function GiaBenKia({ sp, filters }) {
  const { data, error } = useApi('/api/so-gia', filters);
  // Bản lưu cũ trong trình duyệt chưa có ben_kia: coi như đang tải, bản mới về ngay sau đó.
  if (!data?.ben_kia) return error ? null : <Dong ten="Giá thị trường khác" o={['…', '…']} />;
  const k = data.ben_kia[sp.spu_key] || {};
  const giaXem = sp.gia_xem || [];
  const laGlobal = !!giaXem[0]?.ten;
  const tien = (o) => (o ? fmt.moneyFull(o.gia) : 'Không bán');
  const lan = (tren, duoi, khop) => (tren && duoi && khop ? `${fmt.num(tren / duoi, 2)} lần` : '—');
  const nhan = (ten, muc) => `${ten} so với VN${muc ? ` (thường ${fmt.num(muc, 2)} lần)` : ''}`;
  if (laGlobal) {
    const vn = k.vn || [null, null];
    return (
      <>
        <Dong ten="Giá Việt Nam" o={vn.map(tien)} />
        {k.vn
          ? giaXem.map((g) => (
              <Dong
                key={g.ten}
                ten={nhan(g.ten, data.muc[MUC[g.ten]])}
                o={[lan(g.truoc, vn[0]?.gia, vn[0]?.khop), lan(g.nay, vn[1]?.gia, vn[1]?.khop)]}
              />
            ))
          : null}
      </>
    );
  }
  const g = giaXem[0] || {};
  return [['thai', 'Thái'], ['nhat', 'Nhật']]
    .filter(([b]) => k[b])
    .flatMap(([b, ten]) => [
      <Dong key={b} ten={`Giá ${ten}`} o={k[b].map(tien)} />,
      <Dong key={`${b}_lan`} ten={nhan(ten, data.muc[b])} o={[lan(k[b][0]?.gia, g.truoc, k[b][0]?.khop), lan(k[b][1]?.gia, g.nay, k[b][1]?.khop)]} />,
    ]);
}

/** Vì sao bán tăng / giảm: các dấu hiệu đi kèm và số của hai kỳ 30 ngày. */
export default function LyDoTangGiam({ sp, ky, soGia, lech, ghiChu, onDong }) {
  const ref = useRef(null);
  useEffect(() => {
    if (sp && !ref.current.open) ref.current.showModal();
  }, [sp]);
  if (!sp) return null;
  const giaXem = sp.gia_xem || [];
  // Việt Nam chỉ mở ô này từ dòng báo tăng giá.
  const dauHieu = !giaXem[0]?.ten ? [`Giá tăng ${fmt.num(sp.gia_doi * 100)}%`] : [
    ...sp.dau_hieu.filter((x) => x !== 'Chưa rõ'),
    lech?.cao.length ? `Giá ${lech.cao.join(', ')} cao hơn mức thường` : '',
    lech?.thap.length ? `Giá ${lech.thap.join(', ')} thấp hơn mức thường` : '',
  ].filter(Boolean);
  const giaO = (v, sl) => (v ? fmt.moneyFull(v) : sl ? 'Không thu tiền' : 'Không bán');
  const nhieuNuoc = giaXem.length > 1;
  // Mã bán ít hoặc hai kỳ khác size: vẫn hiện giá nhưng nói rõ chưa so được.
  const ghiGia = giaXem
    .filter((g) => g.truoc && g.nay && g.so_cai < 3 && Math.abs(g.nay / g.truoc - 1) >= 0.01)
    .map((g) => `Giá ${g.ten || 'Việt Nam'} ${g.so_cai ? `chỉ dựa trên ${fmt.num(g.so_cai)} cái cùng loại` : 'của hai kỳ là khác size hoặc màu'} nên chưa đủ để nói tăng hay giảm.`)
    .join(' ');
  const phu = [ghiChu, sp.spu_key === 'B0084' && 'Đã gộp mã cũ B0049.'].filter(Boolean).join(' ');
  const dong = [
    ['Số bán', fmt.num(sp.sl_truoc), fmt.num(sp.sl)],
    ...(nhieuNuoc ? giaXem.map((g) => [`— ở ${g.ten}`, fmt.num(g.sl_truoc), fmt.num(g.sl)]) : []),
    ...giaXem.map((g) => [`Giá ${g.ten || 'Việt Nam'}`, giaO(g.truoc, g.sl_truoc), giaO(g.nay, g.sl)]),
  ];
  return (
    <dialog ref={ref} className="dvkd-xem dvkd-team dvkd-ly-do" onCancel={onDong} onClick={(e) => e.target === ref.current && onDong()}>
      <div className="dvkd-xem-trong">
        <button type="button" className="dvkd-xem-dong" aria-label="Đóng" onClick={onDong}>
          ×
        </button>
        <h3>
          {sp.spu_key}
        </h3>
        <p className="dvkd-phu">{sp.ten_san_pham}</p>
        {!dauHieu.length ? null : (
          <p>
            <strong>{dauHieu.join(', ')}</strong>
          </p>
        )}
        <table>
          <thead>
            <tr>
              <th />
              <th>{ngay(ky.truoc_tu)}–{ngay(ky.truoc_den)}</th>
              <th>{ngay(ky.tu)}–{ngay(ky.den)}</th>
            </tr>
          </thead>
          <tbody>
            {dong.map(([ten, ...o]) => (
              <Dong key={ten} ten={ten} o={o} />
            ))}
            {soGia ? <GiaBenKia sp={sp} filters={soGia} /> : null}
          </tbody>
        </table>
        {ghiGia ? <p className="dvkd-phu">{ghiGia}</p> : null}
        {phu ? <p className="dvkd-phu">{phu}</p> : null}
      </div>
    </dialog>
  );
}
