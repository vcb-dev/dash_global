import { Module } from '@nestjs/common';
import { PrismaModule } from './prisma/prisma.module';
import { HealthController } from './health/health.controller';
import { ApiController } from './api/api.controller';
import { ApiService } from './api/api.service';
import { ApiCacheService } from './api/api-cache.service';
import { AuthController } from './auth/auth.controller';
import { WarmCacheService } from './warm-cache.service';

@Module({
  imports: [PrismaModule],
  controllers: [HealthController, ApiController, AuthController],
  providers: [ApiCacheService, ApiService, WarmCacheService],
})
export class AppModule {}