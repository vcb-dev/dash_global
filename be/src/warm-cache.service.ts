import { Injectable, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { ApiService } from './api/api.service';
import * as auth from '../lib/auth';
import { ENV } from '../lib/db';
import { FE_ORIGIN } from './common/cors';

// Hâm lại định kỳ, chu kỳ NHỎ HƠN TTL cache (180s) để entry luôn còn "fresh"
// → người dùng gần như luôn trúng cache nóng, không phải chờ query nặng.
const WARM_INTERVAL_MS = Math.max(
  30_000,
  Number(ENV.WARM_INTERVAL_SEC || 150) * 1000,
);

@Injectable()
export class WarmCacheService implements OnModuleInit, OnModuleDestroy {
  constructor(private readonly api: ApiService) {}

  private timer: NodeJS.Timeout | null = null;
  private running = false;

  private async runWarm() {
    // Không để hai lượt hâm chồng nhau nếu một lượt chạy lâu hơn chu kỳ.
    if (this.running) return;
    this.running = true;
    try {
      await this.api.warmCache();
    } catch (e) {
      console.warn('warm cache:', e instanceof Error ? e.message : e);
    } finally {
      this.running = false;
    }
  }

  onModuleInit() {
    const port = Number(ENV.PORT || 3847);
    console.log(`BE API → http://localhost:${port}`);
    console.log(`CORS FE_ORIGIN: ${FE_ORIGIN}`);
    console.log(`Schema: ${ENV.DB_SCHEMA || 'global'}`);
    console.log(`Password login: ${auth.passwordAuthEnabled() ? 'on' : 'off'}`);
    console.log(`Warm cache mỗi ${Math.round(WARM_INTERVAL_MS / 1000)}s`);
    setImmediate(() => {
      this.runWarm();
    });
    if (ENV.WARM_DISABLE !== '1') {
      this.timer = setInterval(() => this.runWarm(), WARM_INTERVAL_MS);
      // Không giữ tiến trình sống chỉ vì timer này.
      if (this.timer.unref) this.timer.unref();
    }
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }
}