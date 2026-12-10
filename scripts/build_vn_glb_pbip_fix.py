# -*- coding: utf-8 -*-
"""Tạo D:\\2 thị trường\\VN+GLB_Fixed.pbip — model quan hệ chuẩn từ VN+GLB.pbix."""
from __future__ import annotations

import json
import re
import uuid
from pathlib import Path

from pbixray import PBIXRay

SRC_PBIX = Path(r"D:\2 thị trường\VN+GLB.pbix")
OUT_ROOT = Path(r"D:\2 thị trường")
NAME = "VN+GLB_Fixed"

DT_MAP = {
    2: "int64",
    6: "string",
    8: "double",
    9: "dateTime",
    11: "boolean",
}

HEADER_TABLES = {
    "global fact_don_hang_moi_nhat",
    "vietnam fact_don_hang_moi_nhat",
}
CT_TABLES = {
    "global fact_don_hang_ct_moi_nhat",
    "vietnam fact_don_hang_ct_moi_nhat",
}


def slug_table(name: str) -> str:
    return re.sub(r"[^a-zA-Z0-9_]", "_", name)


def pq_order_fix(table: str, expr: str) -> str:
    expr = expr.strip()
    ind = "\n\t\t\t\t"

    def append_steps(final: str, steps: str) -> str:
        m = re.search(r"\bin\s*\n\s*(\S+)\s*$", expr, re.I | re.S)
        if not m:
            return expr
        prefix = expr[: m.start()].rstrip()
        if not prefix.endswith(","):
            prefix += ","
        body = f"{prefix}\n{steps}\nin\n    {final}"
        return ind + body.replace("\n", ind)

    if table in HEADER_TABLES:
        m = re.search(r"\bin\s*\n\s*(\S+)\s*$", expr, re.I | re.S)
        last = m.group(1)
        steps = f"""    Sorted = Table.Sort({last}, {{"order_id", Order.Ascending}, {{"ngay", Order.Descending}}}),
    Dedup = Table.Distinct(Sorted, {{"order_id"}}),
    Typed = Table.TransformColumnTypes(Dedup, {{{{"order_id", type text}}}})"""
        return append_steps("Typed", steps)

    if table in CT_TABLES:
        m = re.search(r"\bin\s*\n\s*(\S+)\s*$", expr, re.I | re.S)
        last = m.group(1)
        steps = f'    Typed = Table.TransformColumnTypes({last}, {{{{"order_id", type text}}}})'
        return append_steps("Typed", steps)

    return ind + expr.replace("\n", ind)


def col_tmdl(name: str, data_type: int) -> str:
    dt = DT_MAP.get(data_type, "string")
    lines = [
        f"\tcolumn {name}",
        f"\t\tdataType: {dt}",
        f"\t\tsummarizeBy: none",
        f"\t\tsourceColumn: {name}",
    ]
    if dt == "dateTime":
        lines.insert(2, "\t\tformatString: dd/MM/yyyy")
        lines.append("\t\tannotation UnderlyingDateTimeDataType = Date")
    elif dt in ("double", "int64"):
        lines.insert(2, "\t\tformatString: #,0")
    if name == "lan_tai":
        lines.append("\t\tisHidden")
    return "\n".join(lines) + "\n\n"


def write_relationships(path: Path) -> None:
    def rel(rid: str, fr: str, fc: str, to: str, tc: str) -> str:
        return (
            f"relationship {rid}\n"
            f"\tfromColumn: '{fr}'.{fc}\n"
            f"\ttoColumn: '{to}'.{tc}\n\n"
        )

    chunks = []
    g = "global"
    v = "vietnam"
    specs = [
        (f"{g} fact_ton_kho_moi_nhat", "ngay", f"{g} dim_date", "ngay"),
        (f"{g} fact_ton_kho_moi_nhat", "kho", f"{g} dim_kho", "kho"),
        (f"{g} fact_ton_kho_moi_nhat", "spu_key", f"{g} dim_spu", "spu_key"),
        (f"{g} fact_doanh_thu_moi_nhat", "ngay", f"{g} dim_date", "ngay"),
        (f"{g} fact_doanh_thu_moi_nhat", "kho", f"{g} dim_kho", "kho"),
        (f"{g} fact_doanh_thu_moi_nhat", "spu_key", f"{g} dim_spu", "spu_key"),
        (f"{g} fact_don_hang_moi_nhat", "ngay", f"{g} dim_date", "ngay"),
        (f"{g} fact_don_hang_moi_nhat", "kho", f"{g} dim_kho", "kho"),
        (f"{g} fact_don_hang_ct_moi_nhat", "spu_key", f"{g} dim_spu", "spu_key"),
        (f"{g} fact_don_hang_ct_moi_nhat", "order_id", f"{g} fact_don_hang_moi_nhat", "order_id"),
        (f"{g} fact_don_kho_moi_nhat", "ngay", f"{g} dim_date", "ngay"),
        (f"{g} fact_don_kho_moi_nhat", "kho", f"{g} dim_kho", "kho"),
        (f"{g} fact_po_moi_nhat", "ngay", f"{g} dim_date", "ngay"),
        (f"{g} fact_po_moi_nhat", "spu_key", f"{g} dim_spu", "spu_key"),
        (f"{v} fact_ton_kho_moi_nhat", "ngay", f"{v} dim_date", "date_key"),
        (f"{v} fact_ton_kho_moi_nhat", "kho", f"{v} dim_kho", "kho"),
        (f"{v} fact_ton_kho_moi_nhat", "spu_key", f"{v} dim_spu", "spu_key"),
        (f"{v} fact_doanh_thu_moi_nhat", "ngay", f"{v} dim_date", "date_key"),
        (f"{v} fact_doanh_thu_moi_nhat", "kho", f"{v} dim_kho", "kho"),
        (f"{v} fact_doanh_thu_moi_nhat", "spu_key", f"{v} dim_spu", "spu_key"),
        (f"{v} fact_don_hang_moi_nhat", "ngay", f"{v} dim_date", "date_key"),
        (f"{v} fact_don_hang_moi_nhat", "kho", f"{v} dim_kho", "kho"),
        (f"{v} fact_don_hang_ct_moi_nhat", "spu_key", f"{v} dim_spu", "spu_key"),
        (f"{v} fact_don_hang_ct_moi_nhat", "order_id", f"{v} fact_don_hang_moi_nhat", "order_id"),
        (f"{v} fact_po_moi_nhat", "ngay", f"{v} dim_date", "date_key"),
        (f"{v} fact_po_moi_nhat", "spu_key", f"{v} dim_spu", "spu_key"),
    ]
    for i, (fr, fc, to, tc) in enumerate(specs):
        chunks.append(rel(f"rel_{i:03d}", fr, fc, to, tc))
    path.write_text("".join(chunks), encoding="utf-8")


def main() -> None:
    if not SRC_PBIX.is_file():
        raise SystemExit(f"Không thấy {SRC_PBIX}")

    p = PBIXRay(str(SRC_PBIX))
    biz = sorted(
        t
        for t in p.tables
        if not t.startswith("LocalDate") and not t.startswith("DateTable")
    )
    tc = p.tmschema_columns
    pq_map = {r.TableName: r.Expression for _, r in p.power_query.iterrows()}

    base = OUT_ROOT / NAME
    sm_def = base / f"{NAME}.SemanticModel" / "definition"
    rp_def = base / f"{NAME}.Report" / "definition"
    tables_dir = sm_def / "tables"
    tables_dir.mkdir(parents=True, exist_ok=True)
    rp_def.mkdir(parents=True, exist_ok=True)

    for t in biz:
        cols = tc[tc["TableName"] == t]
        body = "".join(col_tmdl(r.Name, int(r.DataType)) for _, r in cols.iterrows())
        raw_pq = pq_map.get(t, "error")
        if raw_pq == "error":
            raise SystemExit(f"Thiếu Power Query: {t}")
        m_source = pq_order_fix(t, raw_pq)
        part_name = slug_table(t)
        tmdl = (
            f"table '{t}'\n"
            f"\tlineageTag: {uuid.uuid4()}\n\n"
            f"{body}"
            f"\tpartition {part_name} = m\n"
            f"\t\tmode: import\n"
            f"\t\tsource =\n{m_source}\n"
        )
        (tables_dir / f"{part_name}.tmdl").write_text(tmdl, encoding="utf-8")

    model_refs = "\n".join(f"ref table '{t}'" for t in biz)
    order = json.dumps(biz, ensure_ascii=False)
    model = f"""model Model
\tculture: en-US
\tdefaultPowerBIDataSourceVersion: powerBI_V3
\tsourceQueryCulture: vi-VN

annotation PBI_QueryOrder = {order}

{model_refs}

ref cultureInfo en-US
"""
    (sm_def / "model.tmdl").write_text(model, encoding="utf-8")
    (sm_def / "database.tmdl").write_text("database\n\tcompatibilityLevel: 1606\n\n", encoding="utf-8")
    (sm_def / "cultures").mkdir(parents=True, exist_ok=True)
    (sm_def / "cultures" / "en-US.tmdl").write_text("cultureInfo en-US\n\n", encoding="utf-8")
    (base / f"{NAME}.SemanticModel" / "definition.pbism").write_text(
        json.dumps({"version": "4.2", "settings": {}}) + "\n",
        encoding="utf-8",
    )
    write_relationships(sm_def / "relationships.tmdl")

    page_id = "modelcheck01"
    (rp_def / "pages" / page_id).mkdir(parents=True, exist_ok=True)
    (rp_def / "pages" / page_id / "page.json").write_text(
        json.dumps(
            {
                "$schema": "https://developer.microsoft.com/json-schemas/fabric/item/report/definition/page/2.0.0/schema.json",
                "name": page_id,
                "displayName": "Model đã sửa quan hệ",
                "displayOption": "FitToPage",
                "height": 720,
                "width": 1280,
            },
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )
    (rp_def / "pages" / "pages.json").write_text(
        json.dumps({"pages": [page_id], "activePageName": page_id}, indent=2) + "\n",
        encoding="utf-8",
    )
    (rp_def / "report.json").write_text(
        json.dumps(
            {
                "$schema": "https://developer.microsoft.com/json-schemas/fabric/item/report/definition/report/3.0.0/schema.json",
                "themeCollection": {
                    "baseTheme": {
                        "name": "CY25SU10",
                        "reportVersionAtImport": {"visual": "2.4.0", "report": "3.0.0"},
                        "type": "SharedResources",
                    }
                },
                "layoutOptimization": "None",
                "resourcePackages": [],
            },
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )
    (rp_def / "version.json").write_text('{"version": "2.0.0"}\n', encoding="utf-8")
    (base / f"{NAME}.Report" / "definition.pbir").write_text(
        json.dumps(
            {
                "$schema": "https://developer.microsoft.com/json-schemas/fabric/item/report/definitionProperties/2.0.0/schema.json",
                "version": "4.0",
                "datasetReference": {"byPath": {"path": f"../{NAME}.SemanticModel"}},
            },
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )

    plat = {
        "$schema": "https://developer.microsoft.com/json-schemas/fabric/gitIntegration/platformProperties/2.0.0/schema.json",
        "metadata": {"type": "SemanticModel", "displayName": NAME},
        "config": {"version": "2.0", "logicalId": str(uuid.uuid4())},
    }
    (base / f"{NAME}.SemanticModel" / ".platform").write_text(
        json.dumps(plat, indent=2) + "\n", encoding="utf-8"
    )
    plat["metadata"]["type"] = "Report"
    (base / f"{NAME}.Report" / ".platform").write_text(
        json.dumps(plat, indent=2) + "\n", encoding="utf-8"
    )

    (OUT_ROOT / f"{NAME}.pbip").write_text(
        json.dumps(
            {
                "version": "1.0",
                "artifacts": [{"report": {"path": f"{NAME}.Report"}}],
                "settings": {"enableAutoRecovery": True},
            },
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )

    audit = """# VN+GLB.pbix — lỗi đã tìm thấy (trên file cũ)

## Quan hệ sai (17 dòng cũ)
- Global fact → **vietnam dim_spu** (4 fact + PO): xóa hết.
- **global dim_spu** ↔ **vietnam dim_spu** (1:1 Both): xóa.
- **Không có** `dim_date` ↔ fact (slicer ngày không chạy).
- **Không có** `global dim_spu` ↔ fact Global.
- **vietnam fact_don_hang_ct** → `dim_kho` (nên lọc kho qua header).
- **global** CT → header `order_id` có nhưng **Inactive**.
- **Không có** vietnam CT → header `order_id`.

## Database (Supabase)
- **Global:** `order_id` header unique; CT khớp header; fact.`kho` = `dim_kho.kho` (text).
- **Vietnam `dim_date`:** `date_key` = ngày (date); cột **`ngay` = số 1–31** (ngày trong tháng) — PBI nối fact.`ngay` → **`dim_date.date_key`**, không phải `dim_date.ngay`.
- **Vietnam header:** 17 `order_id` trùng tên nhưng **`system_id` khác** (2 đơn Sapo) → dedup PQ hoặc sửa ETL sau.

## File mới
Mở **`VN+GLB_Fixed.pbip`**: **26 quan hệ** (VN date = `date_key`), CT → header *:1, dedup header.

## Mở
Power BI Desktop → `D:\\2 thị trường\\VN+GLB_Fixed.pbip` → nhập credential Supabase → Close (không autodetect).
"""
    (OUT_ROOT / "LOI_VA_FILE_SUA.md").write_text(audit, encoding="utf-8")
    print("OK:", OUT_ROOT / f"{NAME}.pbip")


if __name__ == "__main__":
    main()