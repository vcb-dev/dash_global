# -*- coding: utf-8 -*-
"""Tạo docs/POWERBI_SUPABASE_LAM_SACH.docx — chạy: python scripts/gen_powerbi_supabase_doc.py"""
from pathlib import Path

from docx import Document
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.shared import Pt

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "docs" / "POWERBI_SUPABASE_LAM_SACH.docx"


def add_table(doc, headers, rows):
    t = doc.add_table(rows=1 + len(rows), cols=len(headers))
    t.style = "Table Grid"
    for i, h in enumerate(headers):
        t.rows[0].cells[i].text = h
    for ri, row in enumerate(rows):
        for ci, val in enumerate(row):
            t.rows[ri + 1].cells[ci].text = str(val)
    doc.add_paragraph()


def main():
    doc = Document()
    style = doc.styles["Normal"]
    style.font.name = "Arial"
    style.font.size = Pt(11)

    title = doc.add_heading("Supabase schema global — Dọn dữ liệu & hướng dẫn Power BI", 0)
    title.alignment = WD_ALIGN_PARAGRAPH.CENTER

    doc.add_paragraph(
        "Tài liệu mô tả luồng tồn/doanh thu trên Supabase (schema global), "
        "việc làm sạch batch thừa, và cách nối Power BI để số khớp POS và Dash."
    )
    doc.add_paragraph("Ngày cập nhật: 09/12/2026.")

    doc.add_heading("1. Vấn đề thường gặp", level=1)
    doc.add_paragraph(
        "Bảng fact_doanh_thu, fact_ton_kho, fact_don_hang, … lưu theo cột lan_tai (mỗi lần sync một batch). "
        "Nếu SUM trực tiếp fact_ton_kho WHERE ngay = … mà không lọc batch, số SL/GT bị cộng chồng "
        "(ví dụ tổng 3 kho ~4716 SL thay vì ~2241)."
    )
    doc.add_paragraph(
        "Dash và Power BI phải đọc view *_moi_nhat — chỉ batch mới nhất theo lich_su_nap."
    )

    doc.add_heading("2. Đã xử lý trên Supabase (09/12/2026)", level=1)
    add_table(
        doc,
        ["Hạng mục", "Kết quả"],
        [
            ["Xóa object không dùng", "dim_sku_attrs, ton_xau_chot; view fact_don_hang_bi, fact_don_hang_ct_bi, vw_doanh_thu_tong"],
            ["Prune batch cũ", "Mỗi fact chỉ giữ 1 lan_tai (max trong lich_su_nap)"],
            ["fact_ton_kho", "72.197 dòng → 12.969; ~15 MB → ~2,6 MB"],
            ["fact_don_hang / ct", "Giảm ~50% dòng tương tự"],
            ["Index", "(lan_tai, ngay, kho), spu, status — phục vụ filter Dash"],
            ["dim_kho", "Bổ sung KHO NHẬT BẢN KHÔNG VAT (đủ 3 kho)"],
            ["pbi_catalog", "View danh mục object nên import PBI"],
        ],
    )

    doc.add_heading("3. Số đối chiếu tồn (moi_nhat, 08/12/2026)", level=1)
    add_table(
        doc,
        ["Kho", "SL tồn cuối", "GT tồn (VND)"],
        [
            ["KHO THÁI LAN", "1.737", "~781.450.432"],
            ["KHO NHẬT BẢN KHÔNG VAT", "437", "~176.361.852"],
            ["KHO NHẬT BẢN", "67", "~39.326.515"],
            ["Tổng 3 kho", "2.241", "~997.138.799"],
        ],
    )
    doc.add_paragraph(
        "Màn Dash (lọc dim: chỉ Sản phẩm, bỏ Mã trung gian/Dịch vụ/Các sản phẩm khác) thấp hơn raw về SL "
        "(~1.568 SL) nhưng GT gần POS — dùng khối C trong scripts/verify_ton_kho_supabase.sql."
    )

    doc.add_heading("4. Power BI — nối dữ liệu", level=1)
    doc.add_paragraph("PostgreSQL / Supabase: schema global (không dùng bảng fact thô có lan_tai).")
    add_table(
        doc,
        ["Bảng / view", "Vai trò", "Khóa join"],
        [
            ["dim_date", "Lịch", "ngay"],
            ["dim_kho", "Kho", "kho"],
            ["dim_spu", "SPU", "spu_key"],
            ["fact_doanh_thu_moi_nhat", "Doanh thu", "ngay, kho, spu_key"],
            ["fact_ton_kho_moi_nhat", "Tồn kho", "ngay, kho, spu_key"],
            ["fact_don_hang_moi_nhat", "Đơn", "ngay, kho"],
            ["fact_don_hang_ct_moi_nhat", "Chi tiết đơn", "spu_key, order_id"],
            ["fact_po_moi_nhat", "PO", "spu_key"],
            ["vw_day_ton_xau", "Tồn xấu", "ngay, spu_key"],
        ],
    )
    doc.add_paragraph(
        "Trong Power BI Desktop: Get data → PostgreSQL → chọn các view trên. "
        "File mẫu: powerbi/Pancake_Supabase*.pbix (partition đã trỏ fact_ton_kho_moi_nhat)."
    )
    doc.add_paragraph(
        "SQL Editor: SELECT * FROM global.pbi_catalog ORDER BY layer, object_name — danh sách object chuẩn."
    )

    doc.add_heading("5. Luồng sync & bảo trì", level=1)
    doc.add_paragraph("Sau mỗi sync, script tự xóa batch cũ (prune) — không cần SUM tay.")
    add_table(
        doc,
        ["Lệnh", "Mục đích"],
        [
            ["node scripts/sync_dt_ton.js <from> <to>", "Kéo tồn POS → fact_ton_kho"],
            ["node scripts/sync_orders_funnel.js <from> <to>", "Đơn + DT view từ đơn"],
            ["node scripts/cleanup_global_schema.js", "Dọn toàn bộ: prune + index + VACUUM FULL (định kỳ)"],
            ["node scripts/apply_global_pbi_layer.js", "Comment + pbi_catalog + dim_kho"],
        ],
    )

    doc.add_heading("6. Kiểm tra nhanh (SQL Editor)", level=1)
    doc.add_paragraph("Dùng file scripts/verify_ton_kho_supabase.sql — khối B (raw 3 kho) và C (Dash).")
    doc.add_paragraph(
        "So sánh fact thô vs moi_nhat:\n"
        "WITH c AS (SELECT DATE '2026-12-08' chot) SELECT 'fact_ton_kho' nguon, sum(inventory_qty) FROM global.fact_ton_kho, c WHERE ngay=chot "
        "UNION ALL SELECT 'moi_nhat', sum(inventory_qty) FROM global.fact_ton_kho_moi_nhat, c WHERE ngay=chot;"
    )

    doc.add_heading("7. Không làm", level=1)
    bullets = [
        "Không import fact_ton_kho / fact_doanh_thu thô vào PBI (có lan_tai, dễ nhân đôi).",
        "Không DROP batch đang là max trong lich_su_nap.",
        "Không so sánh ngày sai (vd. 2023 thay vì 2026).",
    ]
    for b in bullets:
        doc.add_paragraph(b, style="List Bullet")

    OUT.parent.mkdir(parents=True, exist_ok=True)
    doc.save(OUT)
    print("Wrote", OUT)


if __name__ == "__main__":
    main()