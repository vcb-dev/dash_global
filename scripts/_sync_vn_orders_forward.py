"""Nạp đơn Sapo MỚI (và cập nhật đơn cũ) vào vietnam.fact_order + fact_order_line.
sync_sapo_orders_funnel.js chỉ cập nhật đơn đã có → phải chạy script này trước.

  python scripts/_sync_vn_orders_forward.py 2026-12-01 2026-12-23   (ngày theo giờ VN)
"""
import sys
from datetime import datetime, timedelta
sys.path.insert(0, r'D:/Cursor/Việt Nam')
from etl.sync import sync_orders, client

if __name__ == '__main__':
    tu, den = sys.argv[1], sys.argv[2]
    # 00:00 giờ VN = 17:00 UTC hôm trước
    dau = datetime.strptime(tu, '%Y-%m-%d') - timedelta(hours=7)
    cuoi = datetime.strptime(den, '%Y-%m-%d') + timedelta(hours=17) - timedelta(seconds=1)
    f = '%Y-%m-%dT%H:%M:%SZ'
    n_o, n_l = sync_orders(client(), created_min=dau.strftime(f), created_max=cuoi.strftime(f), resume=False)
    print(f'OK forward orders: orders={n_o} lines={n_l}')
