import { Injectable, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { ApiService } from './api/api.service';
import * as auth from '../lib/auth';
import { ENV } from '../lib/db';
import { FE_ORIGIN } from './common/cors';

// Hâm lại định kỳ, chu kỳ NHỎ HƠN TTL cache (600s) nhưng đủ thưa để không chiếm hết pool DB chung.
const WARM_INTERVAL_MS = Math.max(
  60_000,
  Number(ENV.WARM_INTERVAL_SEC || 480) * 1000,
);
// Lần hâm đầu sau khi BE lên — nhường pool cho /api/filters + overview lúc mở FE.
const WARM_START_DELAY_MS = Math.max(
  0,
  Number(ENV.WARM_START_DELAY_SEC || 15) * 1000,
);

/** Lúc định hâm mà database đang bận thì thử lại sau chừng này, không đợi hết chu kỳ. */
const RETRY_MS = 60_000;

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
      const xong = await this.api.warmCache();
      if (!xong) setTimeout(() => this.runWarm(), RETRY_MS).unref();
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
    console.log(
      `Warm cache mỗi ${Math.round(WARM_INTERVAL_MS / 1000)}s (lần đầu sau ${Math.round(WARM_START_DELAY_MS / 1000)}s)`,
    );
    if (ENV.WARM_DISABLE !== '1') {
      setTimeout(() => this.runWarm(), WARM_START_DELAY_MS);
      this.timer = setInterval(() => this.runWarm(), WARM_INTERVAL_MS);
      // Không giữ tiến trình sống chỉ vì timer này.
      if (this.timer.unref) this.timer.unref();
    }
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }
}