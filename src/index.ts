import { closeChatQueue } from '@/ai/queue/chat.queue'
import app from '@/app'
import { env } from '@/config/env'
import { lens } from '@/lib/lens'
import { prisma } from '@/lib/prisma'
import { qdrant } from '@/lib/qdrant'
import { closeRedis } from '@/lib/redis'
import { scheduleSessionCleanup } from '@/modules/auth/session-cleanup'

scheduleSessionCleanup()

let shuttingDown = false

const shutdown = async () => {
  if (shuttingDown) return
  shuttingDown = true

  await Promise.allSettled([
    closeChatQueue(),
    closeRedis(),
    lens.close(),
    prisma.$disconnect(),
    qdrant.close(),
  ])
}

process.once('SIGINT', () => {
  void shutdown().finally(() => process.exit(0))
})

process.once('SIGTERM', () => {
  void shutdown().finally(() => process.exit(0))
})

console.log(
  `Server running at http://localhost:${env.PORT}`,
)

export default {
  port: env.PORT,
  fetch: app.fetch,
}
