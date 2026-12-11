import { PrismaMemoryStore } from '@anvia/memory-prisma';

import { prisma } from '@/lib/prisma';

export const memory = new PrismaMemoryStore({
  client: prisma,
});