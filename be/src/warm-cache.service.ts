import { Injectable, OnModuleInit } from '@nestjs/common';
import { ApiService } from './api/api.service';
import * as auth from '../lib/auth';
import { ENV } from '../lib/db';
import { FE_ORIGIN } from './common/cors';

@Injectable()
export class WarmCacheService implements OnModuleInit {
  constructor(private readonly api: ApiService) {}

  onModuleInit() {
    const port = Number(ENV.PORT || 3847);
    console.log(`BE API → http://localhost:${port}`);
    console.log(`CORS FE_ORIGIN: ${FE_ORIGIN}`);
    console.log(`Schema: ${ENV.DB_SCHEMA || 'global'}`);
    console.log(`Password login: ${auth.passwordAuthEnabled() ? 'on' : 'off'}`);
    setImmediate(() => {
      this.api.warmCache().catch((e) => console.warn('warm cache:', e.message));
    });
  }
}