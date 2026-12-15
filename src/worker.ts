import { closeChatQueue } from '@/ai/queue/chat.queue'
import { createChatWorker } from '@/ai/queue/chat.worker'
import { env } from '@/config/env'
import { queueConfig } from '@/config/queue'
import { lens } from '@/lib/lens'
import { prisma } from '@/lib/prisma'
import { qdrant } from '@/lib/qdrant'
import { closeRedis } from '@/lib/redis'

const chatWorker = createChatWorker()

let shuttingDown = false

const shutdown = async () => {
  if (shuttingDown) return
  shuttingDown = true

  await chatWorker.close().catch(error => {
    console.error('[Chat Worker Shutdown Error]', {
      name: error instanceof Error ? error.name : 'UnknownError',
    })
  })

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
  `[Chat Worker] Running on queue "${queueConfig.chat.queueName}" (concurrency=${env.CHAT_WORKER_CONCURRENCY})`,
)
