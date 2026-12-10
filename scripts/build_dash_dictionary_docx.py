#!/usr/bin/env python3
"""Tạo DASH_DATA_DICTIONARY.docx từ markdown."""
from __future__ import annotations

import re
import sys
from pathlib import Path

from docx import Document
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.shared import Cm, Pt
from docx.oxml.ns import qn

ROOT = Path(__file__).resolve().parents[1]
MD = ROOT / "docs" / "DASH_DATA_DICTIONARY.md"
OUT = ROOT / "docs" / "DASH_DATA_DICTIONARY.docx"


def set_cell_shading(cell, fill: str) -> None:
    tc = cell._tc
    tcPr = tc.get_or_add_tcPr()
    shd = tcPr.find(qn("w:shd"))
    if shd is None:
        from docx.oxml import OxmlElement

        shd = OxmlElement("w:shd")
        tcPr.append(shd)
    shd.set(qn("w:fill"), fill)
    shd.set(qn("w:val"), "clear")


def add_rich_paragraph(doc: Document, text: str, style: str | None = None) -> None:
    p = doc.add_paragraph(style=style)
    add_rich_paragraph_content(p, text)


def parse_table_lines(lines: list[str]) -> list[list[str]]:
    rows = []
    for line in lines:
        line = line.strip()
        if not line.startswith("|"):
            break
        if re.match(r"^\|[-:\s|]+\|$", line):
            continue
        cells = [c.strip() for c in line.strip("|").split("|")]
        rows.append(cells)
    return rows


def cell_write(cell, text: str) -> None:
    text = normalize_md_inline(text)
    cell.text = ""
    p = cell.paragraphs[0]
    parts = re.split(r"(\*\*[^*]+\*\*|`[^`]+`)", text)
    for part in parts:
        if not part:
            continue
        if part.startswith("**") and part.endswith("**"):
            run = p.add_run(part[2:-2])
            run.bold = True
        elif part.startswith("`") and part.endswith("`"):
            run = p.add_run(part[1:-1])
            run.font.name = "Consolas"
            run.font.size = Pt(9)
        else:
            p.add_run(part)


def add_table_fixed(doc: Document, rows: list[list[str]]) -> None:
    if not rows:
        return
    ncols = max(len(r) for r in rows)
    table = doc.add_table(rows=len(rows), cols=ncols)
    table.style = "Table Grid"
    for i, row in enumerate(rows):
        for j in range(ncols):
            cell_write(table.rows[i].cells[j], row[j] if j < len(row) else "")
            if i == 0:
                set_cell_shading(table.rows[i].cells[j], "E8EEF4")
                for run in table.rows[i].cells[j].paragraphs[0].runs:
                    run.bold = True
    doc.add_paragraph()


def build_from_md(md_path: Path, out_path: Path) -> None:
    lines = md_path.read_text(encoding="utf-8").splitlines()
    doc = Document()
    sect = doc.sections[0]
    sect.top_margin = Cm(2)
    sect.bottom_margin = Cm(2)
    sect.left_margin = Cm(2)
    sect.right_margin = Cm(2)

    style = doc.styles["Normal"]
    style.font.name = "Calibri"
    style.font.size = Pt(11)
    style._element.rPr.rFonts.set(qn("w:eastAsia"), "Calibri")

    i = 0
    in_code = False
    code_lines: list[str] = []

    while i < len(lines):
        line = lines[i]
        if line.strip().startswith("```"):
            if in_code:
                p = doc.add_paragraph()
                run = p.add_run("\n".join(code_lines))
                run.font.name = "Consolas"
                run.font.size = Pt(9)
                code_lines = []
                in_code = False
            else:
                in_code = True
            i += 1
            continue
        if in_code:
            code_lines.append(line)
            i += 1
            continue
        if line.strip() == "---":
            doc.add_paragraph()
            i += 1
            continue
        if line.startswith("# "):
            t = doc.add_heading(line[2:].strip(), level=0)
            t.alignment = WD_ALIGN_PARAGRAPH.CENTER
            i += 1
            continue
        if line.startswith("## "):
            doc.add_heading(line[3:].strip(), level=1)
            i += 1
            continue
        if line.startswith("### "):
            doc.add_heading(line[4:].strip(), level=2)
            i += 1
            continue
        if line.strip().startswith("|"):
            block = []
            while i < len(lines) and lines[i].strip().startswith("|"):
                block.append(lines[i])
                i += 1
            add_table_fixed(doc, parse_table_lines(block))
            continue
        if line.strip().startswith("- "):
            p = doc.add_paragraph(style="List Bullet")
            add_rich_paragraph_content(p, line.strip()[2:])
            i += 1
            continue
        if re.match(r"^\d+\.\s", line.strip()):
            p = doc.add_paragraph(style="List Number")
            add_rich_paragraph_content(p, re.sub(r"^\d+\.\s*", "", line.strip()))
            i += 1
            continue
        if line.strip().startswith("→ "):
            add_rich_paragraph(doc, line.strip())
            i += 1
            continue
        if line.strip().startswith("*") and line.strip().endswith("*"):
            p = doc.add_paragraph()
            run = p.add_run(line.strip().strip("*"))
            run.italic = True
            run.font.size = Pt(10)
            i += 1
            continue
        if line.strip():
            add_rich_paragraph(doc, line.strip())
        i += 1

    out_path.parent.mkdir(parents=True, exist_ok=True)
    doc.save(out_path)
    print("OK:", out_path)


def normalize_md_inline(text: str) -> str:
    return re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", text)


def add_rich_paragraph_content(p, text: str) -> None:
    text = normalize_md_inline(text)
    parts = re.split(r"(\*\*[^*]+\*\*|`[^`]+`)", text)
    for part in parts:
        if not part:
            continue
        if part.startswith("**") and part.endswith("**"):
            run = p.add_run(part[2:-2])
            run.bold = True
        elif part.startswith("`") and part.endswith("`"):
            run = p.add_run(part[1:-1])
            run.font.name = "Consolas"
            run.font.size = Pt(9)
        else:
            p.add_run(part)


if __name__ == "__main__":
    md = Path(sys.argv[1]) if len(sys.argv) > 1 else MD
    out = Path(sys.argv[2]) if len(sys.argv) > 2 else OUT
    build_from_md(md, out)