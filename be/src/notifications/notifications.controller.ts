import { BadRequestException, Body, Controller, Delete, Get, Header, Headers, HttpCode, Post, Query, Req, UnauthorizedException } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import * as auth from '../../lib/auth';
import { listReports } from '../../lib/reportCommon';
import { PushService, type PushDevice } from './push.service';
import { marketsFor } from './report.service';

const isText = (v: unknown, max: number) => typeof v === 'string' && v.length > 0 && v.length <= max;

/** Địa chỉ dịch vụ push phải là https có tên miền, vì máy chủ sẽ gọi tới địa chỉ này. */
function isPushEndpoint(v: unknown): boolean {
  if (!isText(v, 1000)) return false;
  try {
    const u = new URL(v as string);
    return u.protocol === 'https:' && /\.[a-z]{2,}$/i.test(u.hostname);
  } catch {
    return false;
  }
}

/** Đúng dạng PushSubscription.toJSON() của trình duyệt. */
function parseDevice(body: any): PushDevice {
  const { endpoint, keys } = body || {};
  if (!isPushEndpoint(endpoint) || !isText(keys?.p256dh, 200) || !isText(keys?.auth, 100)) {
    throw new BadRequestException({ error: 'Thông tin thiết bị không hợp lệ' });
  }
  return { endpoint, p256dh: keys.p256dh, auth: keys.auth };
}

@Controller('api/notifications')
export class NotificationsController {
  constructor(private readonly push: PushService) {}

  private username(req: FastifyRequest): string {
    const user = auth.getUser(req);
    if (!user) throw new UnauthorizedException({ error: 'unauthorized' });
    return user.username || user.email;
  }

  @Get()
  @Header('Cache-Control', 'no-store')
  async list(@Req() req: FastifyRequest) {
    return { items: await listReports(marketsFor(this.username(req))) };
  }

  /** Khóa công khai để trình duyệt đăng ký nhận thông báo. */
  @Get('push-config')
  @Header('Cache-Control', 'no-store')
  async config(@Req() req: FastifyRequest) {
    this.username(req);
    return { publicKey: await this.push.getPublicKey() };
  }

  @Post('push-subscriptions')
  @HttpCode(200)
  async subscribe(@Req() req: FastifyRequest, @Body() body: unknown, @Headers('user-agent') userAgent?: string) {
    await this.push.subscribe(this.username(req), parseDevice(body), userAgent);
    return { ok: true };
  }

  @Delete('push-subscriptions')
  async unsubscribe(@Req() req: FastifyRequest, @Query('endpoint') endpoint?: string) {
    const username = this.username(req);
    if (!isText(endpoint, 1000)) throw new BadRequestException({ error: 'Thiếu endpoint' });
    await this.push.unsubscribe(username, endpoint);
    return { ok: true };
  }

  /** Gửi thử một thông báo tới mọi thiết bị đang bật của chính mình. */
  @Post('test')
  @HttpCode(200)
  async test(@Req() req: FastifyRequest) {
    const devices = await this.push.sendToUser(this.username(req), {
      title: 'Thông báo thử',
      body: 'Thiết bị này sẽ nhận doanh thu chốt và tồn xấu lúc 9h mỗi sáng.',
      url: '/?notifications=1',
      tag: 'test',
    });
    return { devices };
  }
}
