-- Báo cáo tuần gửi 9h sáng thứ 7. Khóa chính theo ngày gửi nên nhiều máy chủ chạy cùng lúc cũng chỉ gửi một lần.
CREATE TABLE IF NOT EXISTS global.weekly_reports (
  report_date date PRIMARY KEY,
  content jsonb NOT NULL,
  sent_at timestamptz NOT NULL DEFAULT now()
);
