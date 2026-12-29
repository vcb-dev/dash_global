import { Injectable, Logger } from '@nestjs/common';
import webpush from 'web-push';
import * as auth from '../../lib/auth';
import { dbQuery, dbWrite } from '../../lib/db';
import { FE_ORIGIN } from '../common/cors';

/** Nội dung một thông báo, fe/public/push-sw.js đọc đúng các field này. */
export type PushPayload = { title: string; body: string; url?: string; tag?: string };
export type PushDevice = { endpoint: string; p256dh: string; auth: string };
type VapidKeys = { publicKey: string; privateKey: string };

/** Máy đang tắt hoặc mất mạng thì dịch vụ push giữ thông báo bấy lâu để giao khi máy có mạng lại. */
const TTL_SECONDS = 12 * 60 * 60;
const MAX_DEVICES_PER_USER = 10;
/** Dịch vụ push chỉ nhận https hoặc mailto; Apple từ chối địa chỉ localhost. */
const VAPID_SUBJECT = FE_ORIGIN.startsWith('https://') ? FE_ORIGIN : 'mailto:no-reply@localhost';

/**
 * Gửi thông báo đẩy (Web Push) tới các thiết bị đang bật thông báo. Người dùng tự bật / tắt từng thiết bị ở chuông trên web.
 * iPhone chỉ nhận khi đã thêm web vào màn hình chính (iOS 16.4+).
 */
@Injectable()
export class PushService {
  private readonly logger = new Logger(PushService.name);
  private keys: Promise<VapidKeys> | null = null;

  private getKeys(): Promise<VapidKeys> {
    if (!this.keys) {
      this.keys = this.loadKeys().catch((e) => {
        this.keys = null;
        throw e;
      });
    }
    return this.keys;
  }

  /** Khóa lưu trong database, chưa có thì tạo. Nhiều máy chủ cùng tạo thì mọi máy dùng cặp được lưu đầu tiên. */
  private async loadKeys(): Promise<VapidKeys> {
    const read = async () =>
      (await dbQuery('SELECT public_key, private_key FROM global.web_push_keys WHERE id = 1', [])).rows[0] as
        | { public_key: string; private_key: string }
        | undefined;
    let row = await read();
    if (!row) {
      const generated = webpush.generateVAPIDKeys();
      await dbWrite(
        'INSERT INTO global.web_push_keys (id, public_key, private_key) VALUES (1, $1, $2) ON CONFLICT (id) DO NOTHING',
        [generated.publicKey, generated.privateKey],
      );
      row = await read();
    }
    return { publicKey: row.public_key, privateKey: row.private_key };
  }

  async getPublicKey(): Promise<string> {
    return (await this.getKeys()).publicKey;
  }

  /** Bật thông báo trên một thiết bị. Cùng máy đổi tài khoản thì thiết bị chuyển sang tài khoản mới. */
  async subscribe(username: string, device: PushDevice, userAgent?: string) {
    await dbWrite(
      `INSERT INTO global.push_subscriptions (endpoint, username, p256dh, auth, user_agent) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (endpoint) DO UPDATE SET username = excluded.username, p256dh = excluded.p256dh, auth = excluded.auth,
         user_agent = excluded.user_agent`,
      [device.endpoint, username, device.p256dh, device.auth, userAgent?.slice(0, 300) ?? null],
    );
    await dbWrite(
      `DELETE FROM global.push_subscriptions WHERE username = $1 AND endpoint IN (
         SELECT endpoint FROM global.push_subscriptions WHERE username = $1 ORDER BY created_at DESC OFFSET ${MAX_DEVICES_PER_USER})`,
      [username],
    );
  }

  /** Tắt thông báo trên một thiết bị của chính tài khoản đó. */
  async unsubscribe(username: string, endpoint: string) {
    await dbWrite('DELETE FROM global.push_subscriptions WHERE username = $1 AND endpoint = $2', [username, endpoint]);
  }

  /** Tài khoản còn quyền đăng nhập và có ít nhất một thiết bị đang bật thông báo. */
  async listRecipients(): Promise<string[]> {
    const { rows } = await dbQuery('SELECT DISTINCT username FROM global.push_subscriptions', []);
    return rows.map((r) => String(r.username)).filter((u) => auth.isActiveAccount(u));
  }

  /** Gửi tới mọi thiết bị của một tài khoản, trả số thiết bị nhận được. Thiết bị đã gỡ (404 / 410) thì xóa khỏi bảng. */
  async sendToUser(username: string, payload: PushPayload): Promise<number> {
    const keys = await this.getKeys();
    const { rows } = await dbQuery('SELECT endpoint, p256dh, auth FROM global.push_subscriptions WHERE username = $1', [username]);
    const delivered: string[] = [];
    const gone: string[] = [];
    await Promise.all(
      (rows as PushDevice[]).map(async (d) => {
        try {
          await webpush.sendNotification({ endpoint: d.endpoint, keys: { p256dh: d.p256dh, auth: d.auth } }, JSON.stringify(payload), {
            vapidDetails: { subject: VAPID_SUBJECT, ...keys },
            TTL: TTL_SECONDS,
            urgency: 'high',
            timeout: 15_000,
          });
          delivered.push(d.endpoint);
        } catch (e) {
          if (e?.statusCode === 404 || e?.statusCode === 410) gone.push(d.endpoint);
          else this.logger.warn(`Không gửi được tới một thiết bị của ${username}: ${e?.statusCode || ''} ${e?.message || e}`);
        }
      }),
    );
    if (gone.length) await dbWrite('DELETE FROM global.push_subscriptions WHERE endpoint = ANY($1::text[])', [gone]);
    if (delivered.length) {
      await dbWrite('UPDATE global.push_subscriptions SET last_success_at = now() WHERE endpoint = ANY($1::text[])', [delivered]);
    }
    return delivered.length;
  }
}
