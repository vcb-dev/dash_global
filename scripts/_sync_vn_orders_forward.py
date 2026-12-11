"""Chạy forward sync Sapo orders cho ngày mới (12-09 → 12-11) vào vietnam.fact_order.
ETL mặc định chỉ backfill lùi; đây là one-shot forward.
"""
import sys
sys.path.insert(0, r'D:/Cursor/Việt Nam')
from etl.sync import sync_orders, client

if __name__ == '__main__':
    c = client()
    n_o, n_l = sync_orders(
        c,
        created_min='2026-12-01T00:00:00Z',
        created_max='2026-12-11T23:59:59Z',
        resume=False,
    )
    print(f'OK forward orders: orders={n_o} lines={n_l}')
