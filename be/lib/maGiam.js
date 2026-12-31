/**
 * Bán tăng giảm và so giá (Việt Nam và Global), chỉ đọc database: hai bảng ở trang Hành động, cột «Tăng giảm» ở trang Đơn vị kinh doanh.
 *
 * tangGiam: mọi mã có một trong hai kỳ bán từ 5 cái (Global: mọi mã có bán), kèm dấu hiệu. Lệch từ 50% trở lên là cảnh báo.
 * maGiam: mã bán giảm từ một nửa. So 30 ngày đến ngày cuối của bộ lọc với 30 ngày liền trước, chỉ xét mã kỳ trước bán từ 5 cái.
 *   Dấu hiệu chỉ là thứ đi kèm lúc bán giảm, chưa chắc là nguyên nhân. Không có dấu hiệu nào thì ghi «Chưa rõ».
 * soGia: giá khách trả ở Việt Nam so với Thái, Nhật trong cùng 30 ngày đó, chỉ so cùng SKU.
 *
 * - Bán: đơn chốt trừ hủy / hoàn, bỏ hộp, dịch vụ, mã trung gian, dịch vụ xi vàng. B0049 gộp vào B0084 (đổi mã).
 * - Giá là giá sau giảm: tiền của đơn chia về từng dòng theo giá trị dòng. Dòng dưới nửa giá niêm yết (quà tặng, đơn đổi chỉ trả thêm) không tính vào giá.
 * - Video: kênh của thị trường đang xem và kênh chưa gán đơn vị, theo ngày đăng.
 */
const { dbQuery, currentSchema, runWithSchema } = require('./db');
const { DV_LINE_OK, sqlGiaTriKho } = require('./queries');
const { loadTraffic } = require('./traffic');
const { chuanHoaTraffic } = require('./maTraffic');
const { dvKenh, DON_VI_VN, DV_THAI, DV_NHAT, DV_MY } = require('./donVi');

const SO_NGAY = 30;
const BAN_TU = 5;
const GIAM_CON = 0.5;
const TANG_LEN = 1.5;
const NGAY_HET_HANG = 24; // còn hàng dưới 24/30 ngày và ít ngày hơn kỳ trước
const TANG_GIA = 0.05;
const MAU_GIA = 3; // cần ít nhất 3 cái mỗi bên mới so giá
const LECH_CAO = 1.3;
const LECH_THAP = 0.75;
const DV_VN = new Set([...DON_VI_VN.map((d) => d.dv), 'DVKH']);
const DV_GLOBAL = new Set([DV_THAI, DV_NHAT, DV_MY]);

const lui = (ymd, n) => new Date(Date.parse(`${ymd}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
const laNgay = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d || '');
const gopMa = (cot) => `CASE WHEN ${cot} = 'B0049' THEN 'B0084' ELSE ${cot} END`;
const chon = (v) => (v && v !== 'All' ? String(v) : '');

/** Global: mọi mã có bán trong 60 ngày đều có thể bị cảnh báo, cần sẵn tên, tồn, ảnh dù ngày lọc không bán. */
async function maTungBan(den) {
  const r = await dbQuery(
    `SELECT DISTINCT spu_key FROM ${currentSchema()}.fact_doanh_thu_moi_nhat WHERE ngay BETWEEN $1::date AND $2::date AND spu_key IS NOT NULL AND so_luong > 0`,
    [lui(den, 2 * SO_NGAY - 1), den]);
  return r.rows.map((x) => x.spu_key);
}

function ky(q) {
  const den = laNgay(q.to) ? q.to : lui(new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10), 1);
  const tu = lui(den, SO_NGAY - 1);
  return { tu, den, truoc_tu: lui(tu, SO_NGAY), truoc_den: lui(tu, 1) };
}

/** Bán theo SKU × kho, tách kỳ này / kỳ trước. sl_gia, tien: chỉ các dòng dùng để tính giá. */
async function banTheoSku(tu, den, moc, q = {}) {
  const s = currentSchema();
  const p = [tu, den, moc];
  const them = (v) => `$${p.push(v)}`;
  const muc = (v) => `ANY(string_to_array(${them(v)}::text, '|'))`;
  let loc = '';
  const kho = chon(q.kho) ? ` AND o.kho = ${sqlGiaTriKho(them(q.kho), q.kho)}` : '';
  if (chon(q.spu)) loc += ` AND ct.spu_key = ${them(q.spu.trim().toUpperCase())}`;
  if (chon(q.phan_khuc)) loc += ` AND d.phan_khuc = ${muc(q.phan_khuc)}`;
  if (chon(q.phan_nhom)) loc += ` AND d.chung_loai = ${muc(q.phan_nhom)}`;
  if (chon(q.ma_cu_moi)) loc += ` AND coalesce(nullif(btrim(d.ma_cu_moi),''),'Mã cũ') = ${them(q.ma_cu_moi)}`;
  const r = await dbQuery(
    `WITH don AS (
       SELECT o.order_id, o.ngay, o.kho, o.tong_sau_giam::float AS tien_don
       FROM ${s}.fact_don_hang_moi_nhat o
       WHERE o.ngay BETWEEN $1::date AND $2::date AND o.trang_thai_ten NOT IN ('canceled','returned','part_returned','removed','deleted')${kho}
     ), dong AS (
       SELECT ct.order_id, ct.sku, ct.spu_key, ct.so_luong, coalesce(ct.gia_niem_yet,0)::float AS niem_yet, don.ngay AS ngay_don, don.kho AS kho_don, don.tien_don,
              greatest(ct.so_luong * coalesce(ct.gia_niem_yet,0) - coalesce(ct.tong_giam_dong,0), 0)::float AS gt
       FROM don JOIN ${s}.fact_don_hang_ct_moi_nhat ct ON ct.order_id = don.order_id
     ), chia AS (
       SELECT x.*, CASE WHEN x.tong > 0 THEN least(x.tien_don, x.tong) * x.gt / x.tong ELSE 0 END AS tien
       FROM (SELECT dong.*, sum(gt) OVER (PARTITION BY order_id) AS tong FROM dong) x
     )
     SELECT ${gopMa('ct.spu_key')} AS spu, ct.sku, ct.kho_don AS kho, ct.ngay_don >= $3::date AS nay, sum(ct.so_luong)::float AS sl,
            coalesce(sum(ct.so_luong) FILTER (WHERE ct.tien >= 0.5 * ct.niem_yet * ct.so_luong AND ct.tien > 0),0)::float AS sl_gia,
            coalesce(sum(ct.tien) FILTER (WHERE ct.tien >= 0.5 * ct.niem_yet * ct.so_luong AND ct.tien > 0),0)::float AS tien
     FROM chia ct LEFT JOIN ${s}.dim_spu d ON d.spu_key = ct.spu_key
     WHERE ct.so_luong > 0 AND coalesce(ct.spu_key,'') NOT IN ('','KHONG_XAC_DINH') AND coalesce(d.phan_khuc,'') <> 'Mã trung gian'
       AND coalesce(d.phan_khuc,'') <> 'Xi' AND coalesce(d.ten_san_pham,'') !~* '^(dịch vụ|xivang)' AND ct.spu_key !~* '^(dịch vụ|xivang)' AND ${DV_LINE_OK}${loc}
     GROUP BY 1, 2, 3, 4`, p);
  return r.rows;
}

const tenMa = async (ds) => new Map((await dbQuery(
  `SELECT spu_key, ten_san_pham FROM ${currentSchema()}.dim_spu WHERE spu_key = ANY($1::text[])`, [ds])).rows.map((r) => [r.spu_key, r.ten_san_pham]));

const nhomKho = (kho) => (/THÁI/.test(kho || '') ? 'thai' : /MỸ/.test(kho || '') ? 'my' : 'nhat');
/** Global: cùng SKU nhưng giá Thái, Nhật khác nhau nên phải tách. */
const khoaGia = (r) => (currentSchema() === 'global' ? `${r.sku}|${nhomKho(r.kho)}` : r.sku);

/** So giá hai nhóm { khóa SKU: [sl, tiền] }, mỗi SKU nặng theo bên bán ít hơn. */
function soCungSku(a, b) {
  let sl = 0;
  let ta = 0;
  let tb = 0;
  for (const [k, x] of a) {
    const y = b.get(k);
    if (!x[0] || !y?.[0]) continue;
    const w = Math.min(x[0], y[0]);
    sl += w;
    ta += (w * x[1]) / x[0];
    tb += (w * y[1]) / y[0];
  }
  return sl ? { sl, a: ta / sl, b: tb / sl, ty_le: tb / ta } : null;
}
const congGia = (m, k, r) => {
  const x = m.get(k) || [0, 0];
  x[0] += r.sl_gia;
  x[1] += r.tien;
  m.set(k, x);
};

const TEN_NHOM = { nhat: 'Nhật', thai: 'Thái', my: 'Mỹ' };
/** Giá để xem trong ô lý do, Global tách từng nước. Bán ít vẫn hiện, kèm số cái đã so; hai kỳ không có SKU chung thì là giá trung bình riêng từng kỳ (so_cai = 0). */
function giaXem(nhom) {
  const tb = (g) => {
    const [sl, tien] = [...g.values()].reduce((s, x) => [s[0] + x[0], s[1] + x[1]], [0, 0]);
    return sl ? tien / sl : null;
  };
  return Object.keys(TEN_NHOM)
    .filter((k) => nhom[k])
    .map((k) => {
      const { sl, sl_truoc, gNay, gTruoc } = nhom[k];
      const g = soCungSku(gTruoc, gNay);
      return { ten: currentSchema() === 'global' ? TEN_NHOM[k] : '', sl, sl_truoc, truoc: g ? g.a : tb(gTruoc), nay: g ? g.b : tb(gNay), so_cai: g ? g.sl : 0 };
    });
}

async function videoTheoMa(tu, den) {
  const { traffic: t } = await loadTraffic(tu, den).then(chuanHoaTraffic);
  if (!t.ok) return null;
  const dung = currentSchema() === 'global' ? DV_GLOBAL : DV_VN;
  const m = new Map();
  for (const s of t.data) {
    const ma = s.spu === 'B0049' ? 'B0084' : s.spu;
    for (const c of s.channels || []) {
      const dv = dvKenh(c.channel_id, c.channel);
      if (dv.length && !dv.some((x) => dung.has(x))) continue;
      const x = m.get(ma) || { video: 0, view: 0 };
      x.video += Number(c.videos) || 0;
      x.view += Number(c.views) || 0;
      m.set(ma, x);
    }
  }
  return m;
}

/** Bán giảm thì tìm thứ kém đi, bán tăng thì tìm thứ tốt lên. */
function dauHieu(r) {
  const ds = [];
  if (r.sl > r.sl_truoc) {
    if (r.ngay_hang_truoc < NGAY_HET_HANG && r.ngay_hang > r.ngay_hang_truoc) ds.push('Có hàng lại');
    if (r.gia_doi != null && r.gia_doi <= -TANG_GIA) ds.push('Giảm giá');
    if (r.video != null) {
      if (r.video >= 3 && r.video >= 1.5 * r.video_truoc) ds.push('Nhiều video hơn');
      else if (r.view >= 10_000 && r.view >= 2 * r.view_truoc) ds.push('Nhiều view hơn');
    }
    return ds.length ? ds : ['Chưa rõ'];
  }
  if (r.ngay_hang < NGAY_HET_HANG && r.ngay_hang < r.ngay_hang_truoc) ds.push('Hết hàng');
  if (r.gia_doi != null && r.gia_doi >= TANG_GIA) ds.push('Tăng giá');
  if (r.video != null) {
    if (r.video_truoc >= 3 && r.video <= 0.7 * r.video_truoc) ds.push('Ít video hơn');
    else if (r.view_truoc >= 10_000 && r.view <= 0.3 * r.view_truoc) ds.push('Ít view hơn');
  }
  return ds.length ? ds : ['Chưa rõ'];
}

/** Từng mã: bán, giá, ngày còn hàng, video của hai kỳ. `giu` chọn mã cần lấy. */
async function tinhMa(q, giu) {
  const k = ky(q);
  const s = currentSchema();
  const [ban, vNay, vTruoc] = await Promise.all([
    banTheoSku(k.truoc_tu, k.den, k.tu, q),
    videoTheoMa(k.tu, k.den),
    videoTheoMa(k.truoc_tu, k.truoc_den),
  ]);
  const m = new Map();
  for (const r of ban) {
    if (!m.has(r.spu)) m.set(r.spu, { spu_key: r.spu, sl: 0, sl_truoc: 0, gNay: new Map(), gTruoc: new Map(), nhom: {} });
    const x = m.get(r.spu);
    x[r.nay ? 'sl' : 'sl_truoc'] += r.sl;
    congGia(r.nay ? x.gNay : x.gTruoc, khoaGia(r), r);
    const n = (x.nhom[nhomKho(currentSchema() === 'global' ? r.kho : '')] ||= { sl: 0, sl_truoc: 0, gNay: new Map(), gTruoc: new Map() });
    n[r.nay ? 'sl' : 'sl_truoc'] += r.sl;
    congGia(r.nay ? n.gNay : n.gTruoc, r.sku, r);
  }
  const rows = [...m.values()].filter(giu);
  const ds = rows.map((r) => r.spu_key);
  const p = [k.truoc_tu, k.den, k.tu, ds.concat(ds.includes('B0084') ? 'B0049' : [])];
  const kho = chon(q.kho) ? ` AND kho = ${sqlGiaTriKho(`$${p.push(q.kho)}`, q.kho)}` : '';
  const [ton, ten] = ds.length
    ? await Promise.all([
        dbQuery(
          `SELECT spu, count(*) FILTER (WHERE sl > 0 AND ngay >= $3::date)::int AS nay, count(*) FILTER (WHERE sl > 0 AND ngay < $3::date)::int AS truoc,
                  coalesce(max(sl) FILTER (WHERE ngay = cuoi),0)::float AS ton
           FROM (SELECT ${gopMa('spu_key')} AS spu, ngay, sum(greatest(inventory_qty,0)) AS sl, max(ngay) OVER () AS cuoi
                 FROM ${s}.fact_ton_kho_moi_nhat WHERE ngay BETWEEN $1::date AND $2::date AND spu_key = ANY($4::text[])${kho} GROUP BY 1, 2) t
           GROUP BY 1`, p),
        tenMa(ds),
      ])
    : [{ rows: [] }, new Map()];
  const tonMa = new Map(ton.rows.map((r) => [r.spu, r]));
  for (const r of rows) {
    const t = tonMa.get(r.spu_key);
    const g = soCungSku(r.gTruoc, r.gNay);
    const a = vNay?.get(r.spu_key);
    const b = vTruoc?.get(r.spu_key);
    const coVideo = vNay && vTruoc;
    Object.assign(r, {
      ten_san_pham: ten.get(r.spu_key) || '',
      gia_xem: giaXem(r.nhom),
      ton: t?.ton || 0, ngay_hang: t?.nay || 0, ngay_hang_truoc: t?.truoc || 0,
      gia_truoc: g && g.sl >= MAU_GIA ? g.a : null, gia: g && g.sl >= MAU_GIA ? g.b : null, gia_doi: g && g.sl >= MAU_GIA ? g.ty_le - 1 : null,
      video: coVideo ? a?.video || 0 : null, video_truoc: coVideo ? b?.video || 0 : null,
      view: coVideo ? a?.view || 0 : null, view_truoc: coVideo ? b?.view || 0 : null,
    });
    delete r.gNay;
    delete r.gTruoc;
    delete r.nhom;
    r.dau_hieu = dauHieu(r);
  }
  return { ky: k, video_ok: !!(vNay && vTruoc), rows };
}

async function maGiam(q = {}) {
  const r = await tinhMa(q, (x) => x.sl_truoc >= BAN_TU && x.sl <= x.sl_truoc * GIAM_CON);
  r.rows.sort((a, b) => b.sl_truoc - b.sl - (a.sl_truoc - a.sl) || (a.spu_key < b.spu_key ? -1 : 1));
  return r;
}

async function tangGiam(q = {}) {
  const r = await tinhMa(q, (x) => currentSchema() === 'global' || Math.max(x.sl_truoc, x.sl) >= BAN_TU);
  for (const x of r.rows) {
    x.doi = x.sl_truoc ? x.sl / x.sl_truoc - 1 : null; // null: kỳ trước chưa bán
    x.canh_bao = Math.max(x.sl_truoc, x.sl) < BAN_TU ? '' : x.sl >= x.sl_truoc * TANG_LEN ? 'tang' : x.sl <= x.sl_truoc * GIAM_CON ? 'giam' : '';
  }
  return r;
}

const trungVi = (ds) => {
  const a = [...ds].sort((x, y) => x - y);
  const n = a.length;
  return n ? (n % 2 ? a[n >> 1] : (a[n / 2 - 1] + a[n / 2]) / 2) : null;
};

/**
 * Giá của thị trường kia cho ô lý do: { mã: { vn | thai | nhat: [kỳ trước, kỳ này] } }, mỗi ô { gia, khop }.
 * Lấy đúng các SKU mà bên đang xem bán trong kỳ (SKU kỳ đó bên kia không bán thì lấy giá của cả hai kỳ).
 * Không có SKU chung thì là giá trung bình của mã, khop = false nên không tính tỷ lệ.
 */
function giaBenKia(minh, kia) {
  const gom = (ds) => {
    const m = new Map();
    for (const r of ds) {
      if (!m.has(r.spu)) m.set(r.spu, [new Map(), new Map(), new Map()]); // kỳ trước, kỳ này, cả hai
      const x = m.get(r.spu);
      congGia(x[r.nay ? 1 : 0], r.sku, r);
      congGia(x[2], r.sku, r);
    }
    return m;
  };
  const don = (g, sku) => (g.get(sku)?.[0] ? g.get(sku)[1] / g.get(sku)[0] : null);
  const a = gom(minh);
  const out = {};
  for (const [ten, ds] of Object.entries(kia))
    for (const [ma, b] of gom(ds)) {
      const m = a.get(ma);
      if (!m) continue;
      const o = [0, 1].map((i) => {
        let sl = 0;
        let tien = 0;
        for (const [sku, [n]] of [...m[i].values()].some((x) => x[0]) ? m[i] : m[2]) {
          const g = don(b[i], sku) ?? don(b[2], sku);
          if (!n || !g) continue;
          sl += n;
          tien += n * g;
        }
        if (sl) return { gia: tien / sl, khop: true };
        const [n, t] = [...b[2].values()].reduce((s, x) => [s[0] + x[0], s[1] + x[1]], [0, 0]);
        return n ? { gia: t / n, khop: false } : null;
      });
      if (o[0] || o[1]) (out[ma] ||= {})[ten] = o;
    }
  return out;
}

/** Cần quyền xem cả hai thị trường (chặn ở api.service.ts). Chỉ lọc theo mã, không theo kho vì mỗi bên kho khác nhau. */
async function soGia(q = {}) {
  const k = ky(q);
  const loc = { spu: q.spu };
  const lay = (s) => runWithSchema(s, () => banTheoSku(k.truoc_tu, k.den, k.tu, loc));
  const [vnHai, glHai] = await Promise.all([lay('vietnam'), lay('global')]);
  const nuoc = (n) => glHai.filter((r) => nhomKho(r.kho) === n);
  const ben_kia = currentSchema() === 'global' ? giaBenKia(glHai, { vn: vnHai }) : giaBenKia(vnHai, { thai: nuoc('thai'), nhat: nuoc('nhat') });
  const [vn, gl] = [vnHai, glHai].map((ds) => ds.filter((r) => r.nay));
  const gom = (ds) => {
    const m = new Map();
    for (const r of ds) {
      if (!m.has(r.spu)) m.set(r.spu, { sl: 0, g: new Map() });
      const x = m.get(r.spu);
      x.sl += r.sl_gia;
      congGia(x.g, r.sku, r);
    }
    return m;
  };
  const ben = { thai: gom(gl.filter((r) => nhomKho(r.kho) === 'thai')), nhat: gom(gl.filter((r) => nhomKho(r.kho) === 'nhat')) };
  const rows = [];
  for (const [ma, v] of gom(vn)) {
    if (v.sl < MAU_GIA) continue;
    const r = { spu_key: ma, sl_vn: v.sl };
    for (const b of ['thai', 'nhat']) {
      const x = ben[b].get(ma);
      const g = x && x.sl >= MAU_GIA ? soCungSku(v.g, x.g) : null;
      Object.assign(r, { [`vn_${b}`]: g?.a ?? null, [`gia_${b}`]: g?.b ?? null, [`ty_le_${b}`]: g?.ty_le ?? null, [`sl_${b}`]: x?.sl || 0 });
    }
    if (r.ty_le_thai || r.ty_le_nhat) rows.push(r);
  }
  // Mức thường tính trên mọi mã nên đang lọc một mã thì không có mức để so.
  const muc = chon(q.spu) ? { thai: null, nhat: null } : { thai: trungVi(rows.map((r) => r.ty_le_thai).filter(Boolean)), nhat: trungVi(rows.map((r) => r.ty_le_nhat).filter(Boolean)) };
  for (const r of rows) {
    let xa = 0;
    r.lech = [];
    for (const [b, ten] of [['thai', 'Thái'], ['nhat', 'Nhật']]) {
      if (!r[`ty_le_${b}`] || !muc[b]) continue;
      const x = r[`ty_le_${b}`] / muc[b];
      xa = Math.max(xa, Math.abs(Math.log(x)));
      if (x >= LECH_CAO || x <= LECH_THAP || r[`ty_le_${b}`] < 1) r.lech.push(`${ten} ${x > 1 ? 'cao' : 'thấp'}`);
    }
    r.do_lech = xa;
  }
  const ten = await runWithSchema('vietnam', () => tenMa(rows.map((r) => r.spu_key)));
  for (const r of rows) r.ten_san_pham = ten.get(r.spu_key) || '';
  rows.sort((a, b) => (b.lech.length > 0) - (a.lech.length > 0) || b.do_lech - a.do_lech);
  return { ky: { tu: k.tu, den: k.den }, muc, rows, ben_kia };
}

module.exports = { maGiam, tangGiam, soGia, maTungBan };
