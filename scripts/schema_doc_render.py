# -*- coding: utf-8 -*-
"""Render schema catalog → Word (.docx), font Roboto."""
from __future__ import annotations

from pathlib import Path

from docx import Document
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Cm, Pt, RGBColor

from schema_catalog_global import GLOBAL_CATALOG
from schema_catalog_vietnam import VIETNAM_CATALOG

DOCS = Path(__file__).resolve().parents[1] / "docs"
FONT = "Roboto"


def set_font_run(run, size=11, bold=False, color=None):
    run.font.name = FONT
    run._element.rPr.rFonts.set(qn("w:eastAsia"), FONT)
    run.font.size = Pt(size)
    run.bold = bold
    if color:
        run.font.color.rgb = color


def set_doc_default_font(doc: Document) -> None:
    for name in ("Normal", "Heading 1", "Heading 2", "Heading 3", "Title"):
        if name in doc.styles:
            st = doc.styles[name]
            st.font.name = FONT
            st._element.rPr.rFonts.set(qn("w:eastAsia"), FONT)


def shade_cell(cell, fill: str) -> None:
    tc = cell._tc
    tcPr = tc.get_or_add_tcPr()
    shd = tcPr.find(qn("w:shd"))
    if shd is None:
        shd = OxmlElement("w:shd")
        tcPr.append(shd)
    shd.set(qn("w:fill"), fill)
    shd.set(qn("w:val"), "clear")


def write_cell(cell, text: str, *, header=False, mono=False) -> None:
    cell.text = ""
    p = cell.paragraphs[0]
    run = p.add_run(text or "")
    set_font_run(run, size=10 if not header else 10, bold=header, color=RGBColor(0xFF, 0xFF, 0xFF) if header else None)
    if mono and not header:
        run.font.name = "Consolas"
        run._element.rPr.rFonts.set(qn("w:eastAsia"), "Consolas")


def add_meta_block(doc: Document, table: dict) -> None:
    p = doc.add_paragraph()
    for label, key in (
        ("Loại", "kind"),
        ("Grain", "grain"),
        ("Khóa chính (PK)", "pk"),
        ("Nguồn / đồng bộ", "source"),
    ):
        r1 = p.add_run(f"{label}: ")
        set_font_run(r1, bold=True)
        r2 = p.add_run(str(table.get(key) or "—") + "    ")
        set_font_run(r2)
    if table.get("fk"):
        doc.add_paragraph()
        p2 = doc.add_paragraph()
        set_font_run(p2.add_run("Khóa ngoại / liên kết (FK logic): "), bold=True)
        for fk in table["fk"]:
            set_font_run(p2.add_run(fk + " · "), size=10)
    if table.get("dash_note"):
        p3 = doc.add_paragraph()
        set_font_run(p3.add_run("Dash (queries.js): "), bold=True)
        set_font_run(p3.add_run(table["dash_note"]), size=10)


def add_generic_table(doc: Document, headers: list[str], rows: list[list[str]]) -> None:
    if not rows:
        return
    ncols = len(headers)
    tbl = doc.add_table(rows=len(rows) + 1, cols=ncols)
    tbl.style = "Table Grid"
    tbl.alignment = WD_TABLE_ALIGNMENT.CENTER
    for j, h in enumerate(headers):
        write_cell(tbl.rows[0].cells[j], h, header=True)
        shade_cell(tbl.rows[0].cells[j], "2F5496")
    for i, row in enumerate(rows, start=1):
        for j in range(ncols):
            write_cell(tbl.rows[i].cells[j], row[j] if j < len(row) else "")
        if i % 2 == 0:
            for j in range(ncols):
                shade_cell(tbl.rows[i].cells[j], "F5F7FA")
    doc.add_paragraph()


def render_appendices(doc: Document, appendices: list[dict]) -> None:
    for app in appendices:
        doc.add_page_break()
        h = doc.add_heading(app["title"], level=1)
        for r in h.runs:
            set_font_run(r, size=16, bold=True, color=RGBColor(0x2F, 0x54, 0x96))
        if app.get("intro"):
            p = doc.add_paragraph(app["intro"])
            set_font_run(p.runs[0], size=11)
        for block in app.get("tables", []):
            doc.add_heading(block["name"], level=2)
            add_generic_table(doc, block["headers"], block["rows"])


def add_field_table(doc: Document, fields: list[dict]) -> None:
    headers = ["Trường", "Kiểu", "Nghĩa", "Nguồn / công thức trên Dash", "PK/FK"]
    n = len(fields) + 1
    tbl = doc.add_table(rows=n, cols=len(headers))
    tbl.alignment = WD_TABLE_ALIGNMENT.CENTER
    tbl.autofit = True
    for j, h in enumerate(headers):
        write_cell(tbl.rows[0].cells[j], h, header=True)
        shade_cell(tbl.rows[0].cells[j], "2F5496")
    for i, f in enumerate(fields, start=1):
        write_cell(tbl.rows[i].cells[0], f.get("name", ""), mono=True)
        write_cell(tbl.rows[i].cells[1], f.get("type", ""))
        write_cell(tbl.rows[i].cells[2], f.get("meaning", ""))
        write_cell(tbl.rows[i].cells[3], f.get("formula", ""))
        write_cell(tbl.rows[i].cells[4], f.get("key", ""))
        if i % 2 == 0:
            for j in range(5):
                shade_cell(tbl.rows[i].cells[j], "F5F7FA")
    doc.add_paragraph()


def build_catalog_doc(catalog: dict, out_path: Path) -> None:
    doc = Document()
    sect = doc.sections[0]
    sect.top_margin = Cm(1.8)
    sect.bottom_margin = Cm(1.8)
    sect.left_margin = Cm(1.5)
    sect.right_margin = Cm(1.5)
    set_doc_default_font(doc)

    title = doc.add_heading(catalog["title"], 0)
    title.alignment = WD_ALIGN_PARAGRAPH.CENTER
    for r in title.runs:
        set_font_run(r, size=22, bold=True, color=RGBColor(0x1F, 0x38, 0x64))

    sub = doc.add_paragraph(catalog.get("subtitle", ""))
    sub.alignment = WD_ALIGN_PARAGRAPH.CENTER
    set_font_run(sub.runs[0], size=11, color=RGBColor(0x5A, 0x5A, 0x5A))

    doc.add_page_break()
    doc.add_heading("Mục lục bảng / view", level=1)
    for t in catalog["tables"]:
        li = doc.add_paragraph(style="List Bullet")
        set_font_run(li.add_run(f"{t['name']} — {t.get('kind', '')}"), size=11)
    if catalog.get("appendices"):
        li = doc.add_paragraph(style="List Bullet")
        set_font_run(li.add_run(catalog["appendices"][0]["title"]), size=11, bold=True)

    if catalog.get("appendices"):
        render_appendices(doc, catalog["appendices"])

    for t in catalog["tables"]:
        doc.add_page_break()
        h = doc.add_heading(t["name"], level=1)
        for r in h.runs:
            set_font_run(r, size=16, bold=True, color=RGBColor(0x2F, 0x54, 0x96))
        if t.get("desc"):
            p = doc.add_paragraph(t["desc"])
            set_font_run(p.runs[0], size=11)
        add_meta_block(doc, t)
        add_field_table(doc, t["fields"])

    try:
        doc.save(out_path)
    except PermissionError:
        alt = out_path.with_name(out_path.stem + "_moi" + out_path.suffix)
        doc.save(alt)
        print("OK (file dang mo → luu thay)", alt)
        return
    print("OK", out_path)


def main() -> None:
    DOCS.mkdir(parents=True, exist_ok=True)
    build_catalog_doc(GLOBAL_CATALOG, DOCS / "SCHEMA_GLOBAL.docx")
    build_catalog_doc(VIETNAM_CATALOG, DOCS / "SCHEMA_VIETNAM.docx")


if __name__ == "__main__":
    main()