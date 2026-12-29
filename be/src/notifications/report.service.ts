import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import * as auth from '../../lib/auth';
import * as dailyReport from '../../lib/dailyReport';
import { hasReport, isDataReady } from '../../lib/reportCommon';
import * as weeklyReport from '../../lib/weeklyReport';
import { FE_ORIGIN } from '../common/cors';
import { PushService } from './push.service';

const TICK_MS = 60_000;
/** Lỗi thì chờ bấy lâu mới tính lại, tránh dồn truy vấn nặng mỗi phút. */
const RETRY_DELAY_MS = 5 * 60_000;
const SEND_FROM = 9 * 60;
/** Quá giờ này mà số hôm qua vẫn chưa nạp xong thì gửi số của ngày gần nhất đã đủ, có ghi rõ ngày. */
const WAIT_DATA_UNTIL = 10 * 60;
/** Máy chủ khởi động lại sau giờ này thì bỏ báo cáo của hôm đó. */
const SEND_UNTIL = 12 * 60;

type Report = { kind: string; report_date: string; content: object };
type ReportSource = {
  kind: string;
  isDue(today: string): boolean;
  buildReport(today: string, options: { skipFailed: boolean }): Promise<Report>;
  saveReport(report: Report): Promise<boolean>;
  pushText(report: Report, markets: string[]): { title: string; body: string };
};
/** Báo cáo ngày gửi mỗi sáng; báo cáo tuần gửi thêm vào sáng thứ 7. */
const REPORTS: ReportSource[] = [dailyReport, weeklyReport];

/** Thị trường mỗi tài khoản nhận: Global, VN theo quyền xem (USER_PROJECTS); Đồ da gửi cho mọi người bật thông báo. */
export const marketsFor = (username: string): string[] => [...new Set([...auth.projectsFor(username), 'do_da'])];

/** Mỗi sáng từ 9h: chờ dữ liệu hôm qua nạp xong rồi gửi các báo cáo đến hạn, mỗi báo cáo một thông báo. */
@Injectable()
export class ReportService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ReportService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private doneDate = '';
  private retryAt = 0;

  constructor(private readonly push: PushService) {}

  onModuleInit() {
    // Máy lập trình viên trỏ cùng database với web thật: chỉ web thật (https) mới tự gửi báo cáo.
    if (!FE_ORIGIN.startsWith('https://')) return;
    this.logger.log('Gửi báo cáo ngày từ 9h sáng, báo cáo tuần từ 9h sáng thứ 7');
    this.timer = setInterval(() => void this.tick(new Date()), TICK_MS);
    this.timer.unref?.();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async tick(now: Date) {
    const [today, time] = now.toLocaleString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' }).split(' ');
    const minutes = Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
    if (minutes < SEND_FROM || minutes >= SEND_UNTIL || this.doneDate === today) return;
    if (this.running || now.getTime() < this.retryAt) return;
    this.running = true;
    try {
      const waitedEnough = minutes >= WAIT_DATA_UNTIL;
      for (const source of REPORTS) {
        if (!source.isDue(today) || (await hasReport(source.kind, today))) continue;
        if (!waitedEnough && !(await isDataReady(today))) return;
        const report = await source.buildReport(today, { skipFailed: waitedEnough });
        if (await source.saveReport(report)) await this.sendToAll(source, report);
      }
      this.doneDate = today;
    } catch (e) {
      this.retryAt = now.getTime() + RETRY_DELAY_MS;
      this.logger.error(`Chưa gửi được báo cáo ngày ${today}, thử lại sau 5 phút: ${e?.message || e}`);
    } finally {
      this.running = false;
    }
  }

  private async sendToAll(source: ReportSource, report: Report) {
    const id = `${report.kind}-${report.report_date}`;
    const usernames = await this.push.listRecipients();
    let devices = 0;
    for (const username of usernames) {
      devices += await this.push
        .sendToUser(username, { ...source.pushText(report, marketsFor(username)), url: `/?notifications=${id}`, tag: `report-${id}` })
        .catch((e) => {
          this.logger.error(`Không gửi được cho ${username}: ${e?.message || e}`);
          return 0;
        });
    }
    this.logger.log(`Đã gửi báo cáo ${id}: ${usernames.length} tài khoản, ${devices} thiết bị`);
  }
}
