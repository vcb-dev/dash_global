import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import compress from '@fastify/compress';
import { AppModule } from './app.module';
import { ENV } from '../lib/db';
import { corsOriginDelegate } from './common/cors';

// DB rớt mạng giữa chừng: truy vấn chạy song song có thể lỗi trước khi được await → Node mặc định
// tắt cả server. Ghi log và phục vụ tiếp; request đang chờ truy vấn đó vẫn nhận lỗi như thường.
process.on('unhandledRejection', (e: any) => {
  console.error('[unhandledRejection]', e?.message || e);
});

async function bootstrap() {
  const app = await NestFactory.create<NestFastifyApplication>(AppModule, new FastifyAdapter());
  await app.register(compress, { threshold: 1024 });
  app.enableCors({
    origin: corsOriginDelegate,
    credentials: true,
    methods: ['GET', 'POST', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type'],
  });

  const port = Number(ENV.PORT || 3847);
  await app.listen(port, '0.0.0.0');
}

bootstrap().catch((e) => {
  console.error(e);
  process.exit(1);
});