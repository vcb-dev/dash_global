import { Module } from '@nestjs/common';
import { NotificationsController } from './notifications.controller';
import { PushService } from './push.service';
import { ReportService } from './report.service';

/** Thông báo: báo cáo ngày lúc 9h, báo cáo tuần lúc 9h thứ 7, bật / tắt thông báo đẩy trên từng thiết bị, danh sách cho chuông trên web. */
@Module({
  controllers: [NotificationsController],
  providers: [PushService, ReportService],
})
export class NotificationsModule {}
