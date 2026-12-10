# -*- coding: utf-8 -*-
"""Phụ lục: quy tắc lọc tồn — gắn vào catalog Global & VN."""

TON_FILTER_APPENDIX = {
    "title": "Phụ lục A — Quy tắc lọc tồn kho trên Dash",
    "intro": (
        "Mọi KPI tồn đọc từ fact_ton_kho_moi_nhat tại ngày asOf (max ngay trong kỳ filter, "
        "hoặc lùi ≤ to). Các điều kiện dưới là phần BE (queries.js) — chip FE chỉ thêm khi người dùng chọn."
    ),
    "tables": [
        {
            "name": "Lọc cố định theo schema",
            "headers": ["Điều kiện", "Global (POS)", "Việt Nam (Sapo)"],
            "rows": [
                [
                    "Phạm vi kho",
                    "sqlTonKhoScope: chỉ KHO THÁI LAN, KHO NHẬT BẢN, KHO NHẬT BẢN KHÔNG VAT (kể cả chip Tất cả)",
                    "fact_ton_kho_moi_nhat đã loại kho ∈ vietnam.kho_loai_tru (Vân Phong Các VAT, Đồ da, kho huỷ, hàng mượn, chờ xử lý…)",
                ],
                [
                    "Ngày tồn",
                    "tonCuoiKyNgay(from,to): asOf = max(ngay) trong [from,to]; không có → max(ngay)≤to",
                    "Giống Global",
                ],
                [
                    "Cách cộng KPI",
                    "sum(inventory_qty) / sum(inventory_value) tại đúng 1 ngày asOf — không cộng nhiều ngày trong kỳ",
                    "Giống",
                ],
                [
                    "So với POS «Xuất nhập kho» — Tồn cuối kỳ",
                    "Dash kéo inventory_analytics/inventory (end_inventory / end_inventory_value). Báo cáo XNK trên POS có thể thấp hơn (vd. KHO THÁI 08/12/2026: POS ~1.726 SL / ~771,7tr vs DB sync ~1.971 / ~874tr). Lọc dim Dash còn thấp hơn nữa (~1.345 SL).",
                    "Cùng ghi chú — cần API/trích XNK nếu muốn khớp POS tuyệt đối",
                ],
            ],
        },
        {
            "name": "Lọc dim_spu — được đưa vào báo cáo tồn (hàng hợp lệ)",
            "headers": ["#", "Điều kiện SQL", "Ý nghĩa"],
            "rows": [
                ["1", "coalesce(d.loai_ma,'Sản phẩm') = 'Sản phẩm'", "Chỉ mã loại Sản phẩm (loại trừ hộng/phụ kiện/DV trên dim)"],
                [
                    "2",
                    "coalesce(d.phan_khuc,'') NOT IN ('Mã trung gian','Dịch vụ/Đặt hàng')",
                    "Bỏ mã trung gian & dịch vụ/đặt hàng gắn trên dim (TG/DV tồn không vào KPI chuẩn)",
                ],
                [
                    "3",
                    "coalesce(d.chung_loai,'') <> 'Các sản phẩm khác'",
                    "Bỏ nhóm catch-all trên dim",
                ],
                [
                    "4",
                    "coalesce(t.inventory_qty,0) <> 0",
                    "Chỉ dòng còn tồn SL (hầu hết màn Tồn kho & chart GT tồn)",
                ],
            ],
        },
        {
            "name": "Lọc bổ sung theo màn hình (dim tĩnh)",
            "headers": ["Màn / API", "Thêm so với bảng trên", "Ghi chú"],
            "rows": [
                [
                    "Tồn kho + Overview tồn",
                    "Không loại dim 'Hàng mới'",
                    "Mã mới nhập kho vẫn tính SL/GT; bucket tồn xấu/chậm = sl_30 theo kho",
                ],
                [
                    "Overview — chart GT tồn (ton_pk)",
                    "Cùng sqlTonKhoDimIn (bỏ TG/DV, giữ Hàng mới)",
                    "Bucket hiển thị từ sl_30, không từ dim.phan_khuc",
                ],
                [
                    "Overview — sparkline / KPI SL·GT tồn",
                    "inventory_qty≠0 + chip kho/nhóm/SPU",
                    "Cùng rule với trang Tồn kho",
                ],
                [
                    "Overview — Top tồn xấu (topTon)",
                    "Chỉ sl_30=0 (tồn xấu động); vẫn gồm dim Hàng mới nếu có SL",
                    "sl_30 theo đúng kho",
                ],
                [
                    "Overview — bảng Tổng SPU (cột SL tồn)",
                    "spuActiveTrongKy + tồn tại tonAsOf: inventory_qty≠0",
                    "Mã active = có bán kỳ hoặc còn tồn ngày chốt",
                ],
            ],
        },
        {
            "name": "Chip lọc FE (khi user chọn — factFilters / dimWhere)",
            "headers": ["Chip", "Cột / join", "Áp dụng tồn"],
            "rows": [
                ["Kho", "t.kho = :kho", "Có — trừ Global đã giới hạn 3 kho"],
                ["Phân khúc (chip)", "dim_spu.phan_khuc", "Trang Tồn kho: lọc sau bucket động (filtered WHERE phan_khuc = chip). Chart Overview GT tồn: chip phan_khuc tắt khi gom bucket động (qNoPk)"],
                ["Phân nhóm", "dim_spu.chung_loai", "Có — dimWhere"],
                ["Mã cũ / Mới", "dim_spu.ma_cu_moi (Global); VN: sqlMaCuMoiAtSale trên DT", "Có trên tồn qua dimWhere"],
                ["SPU", "spu_key", "Có"],
            ],
        },
        {
            "name": "Phân khúc động (Tồn xấu / Bán chậm…) — không lấy dim.phan_khuc tĩnh",
            "headers": ["Thành phần", "Công thức"],
            "rows": [
                [
                    "sl_30 (theo kho)",
                    "sum(fact_doanh_thu_moi_nhat.so_luong) WHERE ngay BETWEEN (asOf − 1 tháng) AND asOf, GROUP BY spu_key, kho",
                ],
                [
                    "Bucket hiển thị",
                    "sl_30=0 → Tồn xấu | 1–9 → Bán chậm | 10–29 → Bán thường | ≥30 → Bán chạy",
                ],
                [
                    "Nguồn dùng",
                    "tonKhoCte, Overview ton_pk, topTon, sparkline tồn (join metric theo kho)",
                ],
                [
                    "Khác DT Overview",
                    "Chart DT theo phân khúc có thêm bucket Hàng mới: ngay_tao_ma ≥ asOf−30 ngày (Global dim; VN dim_product.created_at)",
                ],
            ],
        },
        {
            "name": "Điều KHÔNG lọc vào KPI tồn chuẩn (tóm tắt loại trừ)",
            "headers": ["Loại", "Cách loại"],
            "rows": [
                ["Tồn SL = 0", "inventory_qty = 0 (trừ logic đặc biệt tonSlKpi)"],
                ["Hộp / phụ kiện / DV trên dim", "loai_ma ≠ Sản phẩm hoặc phan_khuc TG/DV"],
                ["Mã trung gian", "phan_khuc = Mã trung gian"],
                ["Nhóm khác", "chung_loai = Các sản phẩm khác"],
                ["Dim Hàng mới", "Vẫn tính tồn nếu inventory_qty>0 (chỉ loại TG/DV)"],
                ["Kho VN loại trừ", "kho_loai_tru"],
                ["Kho ngoài 3 kho Global", "sqlTonKhoScope"],
            ],
        },
    ],
}