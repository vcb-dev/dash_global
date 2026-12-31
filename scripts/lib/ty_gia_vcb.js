/**
 * Tỷ giá Vietcombank theo từng ngày, cột mua chuyển khoản (người dùng chốt 31/12/2026). Chỉ dùng cho đơn Global.
 *
 * - Mỗi đơn nhân tỷ giá của ngày lên đơn (giờ VN), nên POS đổi tỷ giá thì tháng cũ không đổi theo.
 * - Ngày đã qua lấy một lần rồi giữ trong be/.cache/ty_gia_vcb.json; hôm nay thì lấy lại vì trong ngày còn đổi.
 * - Thiếu tỷ giá của ngày nào thì dừng, không tự thay bằng số khác.
 */
const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, '..', '..', 'be', '.cache', 'ty_gia_vcb.json');
const URL_VCB = 'https://www.vietcombank.com.vn/api/exchangerates?date=';
const TIEN = ['THB', 'JPY', 'USD'];
// POS ghi Baht và USD theo đơn vị nhỏ (1 Baht = 100), Yên thì ghi nguyên.
const DON_VI_POS = { THB: 100, USD: 100, JPY: 1 };
const NGHI_MS = 1500; // hỏi lần lượt, chậm: hỏi dồn nhiều ngày một lúc thì Vietcombank từ chối (403)

const homNay = () => new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' }).slice(0, 10);

async function taiNgay(ngay) {
  for (let lan = 1; ; lan++) {
    try {
      const r = await fetch(URL_VCB + ngay, { headers: { 'user-agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(15000) });
      if (r.status === 403 || r.status === 429) throw Object.assign(new Error(`HTTP ${r.status}, Vietcombank đang từ chối, để lúc khác chạy lại`), { dung: true });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const j = await r.json();
      if (String(j.Date).slice(0, 10) !== ngay) throw new Error('trả sai ngày');
      const o = {};
      for (const c of TIEN) {
        const v = Number((j.Data || []).find((x) => x.currencyCode === c)?.transfer);
        if (!(v > 0)) throw new Error(`không có ${c}`);
        o[c] = v;
      }
      return o;
    } catch (e) {
      if (e.dung || lan >= 3) throw new Error(`Tỷ giá Vietcombank ngày ${ngay}: ${e.message}`);
      await new Promise((x) => setTimeout(x, 800 * lan));
    }
  }
}

/**
 * Trả hàm (tiền tệ, ngày) → số nhân với tiền ghi trên POS để ra VND.
 * daLuu: { ngày: {THB,JPY,USD} } các ngày đã chốt trong database, ưu tiên hơn file ở máy: mất file, đổi máy thì tháng cũ vẫn y nguyên.
 */
async function tyGiaVcb(dsNgay, daLuu = {}) {
  const luu = { ...(fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, 'utf8')) : {}), ...daLuu };
  const nay = homNay();
  const bang = { ...luu };
  const can = [...new Set(dsNgay)].filter((d) => d && (d >= nay || !luu[d])).sort();
  const ghi = () => {
    const giu = Object.fromEntries(Object.entries(bang).filter(([d]) => d < nay).sort(([a], [b]) => (a < b ? -1 : 1)));
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.writeFileSync(FILE, JSON.stringify(giu, null, 1));
  };
  try {
    for (const [i, d] of can.entries()) {
      if (i) await new Promise((x) => setTimeout(x, NGHI_MS));
      bang[d] = await taiNgay(d);
    }
  } finally {
    ghi(); // dừng giữa chừng vẫn giữ các ngày đã lấy
  }
  return (ccy, ngay) => {
    if (ccy === 'VND') return 1;
    const v = bang[ngay]?.[ccy];
    if (!v) throw new Error(`Không có tỷ giá ${ccy} ngày ${ngay}`);
    return v / DON_VI_POS[ccy];
  };
}

module.exports = { tyGiaVcb };
