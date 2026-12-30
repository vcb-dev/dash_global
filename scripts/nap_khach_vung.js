#!/usr/bin/env node
/**
 * Khu vực (tỉnh) và giới tính khách của từng đơn, cho 2 bảng khách ở đầu trang Chi tiết doanh thu (be/lib/khachVung.js).
 * Chỉ đọc Sapo và POS. File be/.cache/khach_vung.json chỉ giữ mã đơn, tỉnh, giới tính: không lưu tên, số điện thoại hay địa chỉ.
 * Đơn cũ đã có trong file được giữ lại, đơn trong khoảng ngày chạy thì ghi mới.
 * Chạy: node scripts/nap_khach_vung.js [từ_ngày] [đến_ngày]   (mặc định 10 ngày gần nhất)
 */
const fs = require('fs');
const path = require('path');
if (!fs.existsSync(path.join(__dirname, '..', 'be', 'lib', 'khachVung.js'))) {
  console.log('[khach-vung] không có be/lib ở đây, bỏ qua');
  process.exit(0);
}
const { sapoCreds, sapoFetch } = require('../be/lib/duKienNhap');
const { duongDan } = require('../be/lib/tepDuLieu');

const TH = '10 Bangkok,11 Nonthaburi,12 Pathum Thani,13 Ayutthaya,14 Ang Thong,15 Lopburi,16 Sing Buri,17 Chai Nat,18 Saraburi,20 Chonburi,21 Rayong,22 Chanthaburi,23 Trat,24 Chachoengsao,25 Prachinburi,26 Nakhon Nayok,27 Sa Kaeo,30 Nakhon Ratchasima,31 Buriram,32 Surin,33 Sisaket,34 Ubon Ratchathani,35 Yasothon,36 Chaiyaphum,37 Amnat Charoen,38 Bueng Kan,39 Nong Bua Lamphu,40 Khon Kaen,41 Udon Thani,42 Loei,43 Nong Khai,44 Maha Sarakham,45 Roi Et,46 Kalasin,47 Sakon Nakhon,48 Nakhon Phanom,49 Mukdahan,50 Chiang Mai,51 Lamphun,52 Lampang,53 Uttaradit,54 Phrae,55 Nan,56 Phayao,57 Chiang Rai,58 Mae Hong Son,60 Nakhon Sawan,61 Uthai Thani,62 Kamphaeng Phet,63 Tak,64 Sukhothai,65 Phitsanulok,66 Phichit,67 Phetchabun,70 Ratchaburi,71 Kanchanaburi,72 Suphan Buri,73 Nakhon Pathom,74 Samut Sakhon,75 Samut Songkhram,76 Phetchaburi,77 Prachuap Khiri Khan,80 Nakhon Si Thammarat,81 Krabi,82 Phang Nga,83 Phuket,84 Surat Thani,85 Ranong,86 Chumphon,90 Songkhla,91 Satun,92 Trang,93 Phatthalung,94 Pattani,95 Yala,96 Narathiwat';
const JP = '北海道 Hokkaido,青森 Aomori,岩手 Iwate,宮城 Miyagi,秋田 Akita,山形 Yamagata,福島 Fukushima,茨城 Ibaraki,栃木 Tochigi,群馬 Gunma,埼玉 Saitama,千葉 Chiba,東京都 Tokyo,神奈川 Kanagawa,新潟 Niigata,富山 Toyama,石川県 Ishikawa,福井 Fukui,山梨 Yamanashi,長野 Nagano,岐阜 Gifu,静岡 Shizuoka,愛知 Aichi,三重 Mie,滋賀 Shiga,京都 Kyoto,大阪 Osaka,兵庫 Hyogo,奈良 Nara,和歌山 Wakayama,鳥取 Tottori,島根 Shimane,岡山 Okayama,広島 Hiroshima,山口 Yamaguchi,徳島 Tokushima,香川 Kagawa,愛媛 Ehime,高知 Kochi,福岡 Fukuoka,佐賀 Saga,長崎 Nagasaki,熊本 Kumamoto,大分 Oita,宮崎 Miyazaki,鹿児島 Kagoshima,沖縄 Okinawa';
const BUU_NHAT = '1-9 Hokkaido,10-19 Akita,20-29 Iwate,30-39 Aomori,40-99 Hokkaido,100-208 Tokyo,210-259 Kanagawa,260-299 Chiba,300-319 Ibaraki,320-329 Tochigi,330-369 Saitama,370-379 Gunma,380-399 Nagano,400-409 Yamanashi,410-439 Shizuoka,440-498 Aichi,500-509 Gifu,510-519 Mie,520-529 Shiga,530-599 Osaka,600-629 Kyoto,630-639 Nara,640-649 Wakayama,650-679 Hyogo,680-689 Tottori,690-699 Shimane,700-719 Okayama,720-739 Hiroshima,740-759 Yamaguchi,760-769 Kagawa,770-779 Tokushima,780-789 Kochi,790-799 Ehime,800-839 Fukuoka,840-849 Saga,850-859 Nagasaki,860-869 Kumamoto,870-879 Oita,880-889 Miyazaki,890-899 Kagoshima,900-907 Okinawa,910-919 Fukui,920-929 Ishikawa,930-939 Toyama,940-959 Niigata,960-979 Fukushima,980-989 Miyagi,990-999 Yamagata';
// Tỉnh cũ → tỉnh sau sáp nhập 07/2025.
const GOP = {
  'Tuyên Quang': ['Hà Giang'], 'Lào Cai': ['Yên Bái'], 'Thái Nguyên': ['Bắc Kạn'], 'Phú Thọ': ['Vĩnh Phúc', 'Hòa Bình'], 'Bắc Ninh': ['Bắc Giang'],
  'Hưng Yên': ['Thái Bình'], 'Hải Phòng': ['Hải Dương'], 'Ninh Bình': ['Hà Nam', 'Nam Định'], 'Quảng Trị': ['Quảng Bình'], 'Đà Nẵng': ['Quảng Nam'],
  'Quảng Ngãi': ['Kon Tum'], 'Gia Lai': ['Bình Định'], 'Khánh Hòa': ['Ninh Thuận'], 'Lâm Đồng': ['Đắk Nông', 'Bình Thuận'], 'Đắk Lắk': ['Phú Yên'],
  'TP Hồ Chí Minh': ['Hồ Chí Minh', 'Bình Dương', 'Bà Rịa-Vũng Tàu', 'Bà Rịa - Vũng Tàu'], 'Đồng Nai': ['Bình Phước'], 'Tây Ninh': ['Long An'],
  'Cần Thơ': ['Sóc Trăng', 'Hậu Giang'], 'Vĩnh Long': ['Bến Tre', 'Trà Vinh'], 'Đồng Tháp': ['Tiền Giang'], 'Cà Mau': ['Bạc Liêu'], 'An Giang': ['Kiên Giang'],
  Huế: ['Thừa Thiên Huế'],
};
const tinhMoi = new Map(Object.entries(GOP).flatMap(([moi, cu]) => cu.map((x) => [x, moi])));
const tinhVn = (s) => {
  const t = String(s || '').normalize('NFC').trim();
  return tinhMoi.get(t) || t || null;
};

const thai = new Map(TH.split(',').map((x) => [x.slice(0, 2), x.slice(3)]));
const SAMUT_PRAKAN = new Set(['10130', '10270', '10280', '10290', '10540', '10550', '10560']);
const chuCai = (s) => String(s).toLowerCase().replace(/[^a-z]/g, '');
/** Thái: ô tỉnh sale chọn («ชลบุรี/ Chon Buri»), không có thì đọc mã bưu điện 5 số trong địa chỉ. */
function tinhThai(o, dc) {
  const chon = chuCai(String(o || '').split('/').pop());
  const ten = chon && ([...thai.values(), 'Samut Prakan'].find((x) => chuCai(x) === chon || chon.endsWith(chuCai(x))));
  if (ten) return ten;
  const ma = [...dc.matchAll(/(?<!\d)([1-9]\d{4})(?!\d)/g)].map((x) => x[1]).filter((x) => thai.has(x.slice(0, 2))).pop();
  return ma ? (SAMUT_PRAKAN.has(ma) ? 'Samut Prakan' : thai.get(ma.slice(0, 2))) : null;
}

const nhat = JP.split(',').map((x) => x.split(' '));
const buuNhat = BUU_NHAT.split(',').map((x) => {
  const [r, ten] = x.split(' ');
  return [...r.split('-').map(Number), ten];
});
/** Nhật: tên tỉnh trong địa chỉ (chữ Nhật hoặc Latinh), không có thì mã bưu điện 123-4567. */
function tinhNhat(o, dc) {
  const s = `${o || ''} ${dc}`.normalize('NFKC').replace(/[ーｰ−–—‐]/g, '-');
  const co = nhat.map(([k, r]) => {
    const p = [s.indexOf(k), s.search(new RegExp(`\\b${r}(?![a-z])`, 'i'))].filter((x) => x >= 0);
    return p.length ? [Math.min(...p), r] : null;
  }).filter(Boolean).sort((a, b) => a[0] - b[0])[0];
  if (co) return co[1];
  const m = s.match(/(?<![\d-])(\d{3})\s?-\s?\d{4}(?![\d-])/) || s.match(/(?<![\d-])(\d{3})\d{4}(?![\d-])/);
  return m ? buuNhat.find(([a, b]) => +m[1] >= a && +m[1] <= b)?.[2] || null : null;
}

/** Global: tỉnh kèm nước. country_code của POS là mã điện thoại (66 Thái, 81 Nhật, 1 Mỹ). */
function tinhGlobal(a) {
  const dc = [a.full_address, a.address, a.post_code].filter(Boolean).join(' ');
  const nuoc = String(a.country_code || '') || (/[\u0E00-\u0E7F]/.test(dc) ? '66' : '81');
  const [ten, qg] = nuoc === '66' ? [tinhThai(a.province_name, dc), 'Thái'] : nuoc === '81' ? [tinhNhat(a.province_name, dc), 'Nhật']
    : [String(a.province_name || '').trim() || null, nuoc === '1' ? 'Mỹ' : null];
  return ten ? (qg ? `${ten} (${qg})` : ten) : null;
}

const gioiTinh = (g) => (/^(female|nữ|หญิง)$/i.test(g || '') ? 'F' : /^(male|nam|ชาย)$/i.test(g || '') ? 'M' : '');

const VN = 7 * 3600e3;
const ngayVn = (ms) => new Date(ms + VN).toISOString().slice(0, 10);
const DEN = process.argv[3] || ngayVn(Date.now());
const TU = process.argv[2] || ngayVn(Date.parse(`${DEN}T00:00:00+07:00`) - 10 * 864e5);
const cho = (ms) => new Promise((r) => setTimeout(r, ms));

const env = { ...process.env };
const FILE_ENV = path.join(__dirname, '..', '..', 'Global', 'pancake', '.env');
if (fs.existsSync(FILE_ENV)) {
  for (const l of fs.readFileSync(FILE_ENV, 'utf8').split(/\r?\n/)) {
    const m = l.match(/^\s*([^#=]+)=(.*)$/);
    if (m && !env[m[1].trim()]) env[m[1].trim()] = m[2].trim();
  }
}

const ngays = [];
for (let t = Date.parse(`${TU}T00:00:00+07:00`); ngayVn(t) <= DEN; t += 864e5) ngays.push(ngayVn(t));

async function layJson(goi, ten) {
  for (let lan = 1; ; lan++) {
    let loi;
    try {
      const r = await goi();
      if (r.ok) return await r.json();
      loi = `${ten} ${r.status}`;
    } catch (e) { loi = `${ten} lỗi ${e.name}`; }
    if (lan >= 10) throw new Error(loi);
    await cho(Math.min(8000, 1500 * lan));
  }
}

async function docSapo(ghi) {
  const c = sapoCreds();
  if (!c) throw new Error('thiếu key Sapo');
  const iso = (s) => new Date(s).toISOString().replace('.000', '');
  const hang = [...ngays];
  await Promise.all([1, 2, 3].map(async () => {
    for (let d = hang.shift(); d; d = hang.shift()) {
      for (let p = 1; p < 60; p++) {
        const u = `${c.base}/orders.json?limit=100&page=${p}&created_on_min=${iso(`${d}T00:00:00+07:00`)}&created_on_max=${iso(`${d}T23:59:59+07:00`)}`;
        const ds = (await layJson(() => sapoFetch(u, c.auth), 'Sapo')).orders || [];
        for (const o of ds) ghi(String(o.id), tinhVn(o.shipping_address?.province || o.billing_address?.province || o.customer?.default_address?.province), gioiTinh(o.customer?.gender));
        if (ds.length < 100) break;
      }
    }
  }));
}

async function docPos(ghi) {
  const hang = [];
  for (let i = 0; i < ngays.length; i += 7) hang.push([ngays[i], ngays[Math.min(i + 6, ngays.length - 1)]]);
  const giay = (s) => Date.parse(s) / 1000;
  await Promise.all([1, 2, 3, 4].map(async () => {
    for (let x = hang.shift(); x; x = hang.shift()) {
      for (let p = 1, tp = 1; p <= tp; p++) {
        const u = new URL(`https://pos.pages.fm/api/v1/shops/${env.PANCAKE_SHOP_ID}/orders`);
        const q = { api_key: env.PANCAKE_API_KEY, page_size: 100, page_number: p, startDateTime: giay(`${x[0]}T00:00:00+07:00`), endDateTime: giay(`${x[1]}T23:59:59+07:00`) };
        for (const k in q) u.searchParams.set(k, q[k]);
        const j = await layJson(() => fetch(u, { signal: AbortSignal.timeout(25000) }), 'POS');
        tp = j.total_pages || 1;
        for (const o of j.data || []) ghi(String(o.id), tinhGlobal(o.shipping_address || {}), gioiTinh(o.customer?.gender));
      }
    }
  }));
}

(async () => {
  const f = duongDan('khach_vung');
  let cu = { tinh: [], sapo: {}, global: {} };
  if (fs.existsSync(f)) cu = JSON.parse(fs.readFileSync(f, 'utf8'));
  const tinh = cu.tinh;
  const so = new Map(tinh.map((x, i) => [x, i]));
  const dem = { sapo: 0, global: 0 };
  // Mỗi đơn là «số thứ tự tỉnh + F/M», ví dụ «3F»; thiếu phần nào thì bỏ trống phần đó.
  const ghi = (nguon) => (ma, ten, g) => {
    if (ten && !so.has(ten)) { so.set(ten, tinh.length); tinh.push(ten); }
    cu[nguon][ma] = `${ten ? so.get(ten) : ''}${g}`;
    dem[nguon]++;
  };
  await Promise.all([docSapo(ghi('sapo')), docPos(ghi('global'))]);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify({ luc: new Date().toISOString(), tinh, sapo: cu.sapo, global: cu.global }));
  console.log(`[khach-vung] ${TU} → ${DEN}: Sapo ${dem.sapo} đơn, POS ${dem.global} đơn; trong file có ${Object.keys(cu.sapo).length} + ${Object.keys(cu.global).length} đơn, ${tinh.length} tỉnh`);
  process.exit(0);
})().catch((e) => { console.error('[khach-vung]', e.message, '— giữ file cũ'); process.exit(1); });
