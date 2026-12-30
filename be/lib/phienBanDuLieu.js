/**
 * Dấu nhận biết dữ liệu có đổi hay không, để máy chủ khỏi tính lại các trang khi chưa ai nạp gì mới.
 * Dấu = tổng số dòng đã thêm / sửa / xóa + tệp dữ liệu của mọi bảng trong ba schema (nạp, sửa tay, REFRESH đều làm nó đổi) + ngày hôm nay.
 * Hỏi database 60 giây một lần, chạy phía sau, không bắt request nào chờ.
 */
const { dbQuery } = require('./db');

const HOI_LAI_MS = 60_000;
/** Các bộ nhớ tạm bên trong (đơn đổi, tổng quan…) giữ tối đa 20 phút: dữ liệu phải đứng yên lâu hơn mức này thì số vừa tính mới chắc là số mới. */
const YEN_TOI_THIEU_MS = 30 * 60_000;
const SQL = `SELECT (SELECT sum(n_tup_ins + n_tup_upd + n_tup_del)::text FROM pg_stat_all_tables WHERE schemaname IN ('global','vietnam','do_da'))
  || '|' || (SELECT md5(string_agg(c.oid::text || ':' || c.relfilenode::text, ',' ORDER BY c.oid))
             FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
             WHERE n.nspname IN ('global','vietnam','do_da') AND c.relkind IN ('r','m','v'))
  || '|' || CURRENT_DATE::text || '|' || (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date::text AS v`;

let dau = null;
let doiLuc = Date.now();
let hoiLuc = 0;
let dangHoi = null;

function hoi() {
  if (dangHoi || Date.now() - hoiLuc < HOI_LAI_MS - 5_000) return dangHoi;
  dangHoi = dbQuery(SQL)
    .then((r) => {
      const v = r.rows[0]?.v || null;
      if (v !== dau) {
        dau = v;
        doiLuc = Date.now();
      }
      hoiLuc = Date.now();
    })
    .catch((e) => {
      dau = null; // không biết chắc thì coi như có đổi, quay về cách tính lại theo giờ
      hoiLuc = Date.now();
      console.warn('[phien-ban]', e.message);
    })
    .finally(() => { dangHoi = null; });
  return dangHoi;
}

/** Số tính lúc `luc` còn đúng: dữ liệu đã đứng yên đủ lâu trước lúc đó và đến giờ chưa đổi. */
function conDung(luc) {
  hoi();
  return !!dau && Date.now() - hoiLuc < 3 * HOI_LAI_MS && luc - doiLuc >= YEN_TOI_THIEU_MS;
}

module.exports = { conDung, hoi };
