import { Injectable, OnModuleDestroy } from '@nestjs/common';
import type { PrismaClient } from '@prisma/client';

const { getPrisma } = require('../../lib/prisma-client') as {
  getPrisma: () => PrismaClient;
};

@Injectable()
export class PrismaService implements OnModuleDestroy {
  readonly client = getPrisma();

  async onModuleDestroy() {
    await this.client.$disconnect();
  }
}