-- Thông báo hằng ngày lúc 9h (Web Push + chuông trên web). Đặt ở schema global, dùng chung cho mọi thị trường.

-- Cặp khóa VAPID, máy chủ tự tạo lần đầu. Đổi khóa thì mọi thiết bị phải đăng ký lại (web tự làm khi mở lại).
CREATE TABLE IF NOT EXISTS global.web_push_keys (
  id int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  public_key text NOT NULL,
  private_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Mỗi dòng là một thiết bị / trình duyệt đang bật thông báo. Tắt thông báo thì xóa dòng.
CREATE TABLE IF NOT EXISTS global.push_subscriptions (
  endpoint text PRIMARY KEY,
  username text NOT NULL,
  p256dh text NOT NULL,
  auth text NOT NULL,
  user_agent text,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_success_at timestamptz
);
CREATE INDEX IF NOT EXISTS push_subscriptions_username_idx ON global.push_subscriptions (username);

-- Mỗi ngày một báo cáo. Khóa chính theo ngày nên nhiều máy chủ chạy cùng lúc cũng chỉ gửi một lần.
-- bad_stock_keys: mọi mã tồn xấu lúc báo, để hôm sau biết mã nào mới vào nhóm.
CREATE TABLE IF NOT EXISTS global.daily_reports (
  report_date date PRIMARY KEY,
  content jsonb NOT NULL,
  bad_stock_keys jsonb NOT NULL,
  sent_at timestamptz NOT NULL DEFAULT now()
);
