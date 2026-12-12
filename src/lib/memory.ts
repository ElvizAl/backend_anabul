import { createMemoryScopeKey } from '@anvia/core/memory'
import { PrismaMemoryStore } from '@anvia/memory-prisma'

import { prisma } from '@/lib/prisma'
import { AppError } from '@/shared/errors/app.error'

const delegates = {
  agentMemorySession: prisma.agentMemorySession,
  agentMemoryMessage: prisma.agentMemoryMessage,
  agentMemoryError: prisma.agentMemoryError,
  agentMemoryWrite: prisma.agentMemoryWrite
}

export function createChatMemory(userId: string, chatId: string) {
  return new PrismaMemoryStore({
    client: {
      ...delegates,
      $transaction<T>(operation: (tx: typeof delegates) => Promise<T>) {
        return prisma.$transaction(async tx => {
          // Hold the chat only for the memory write, never during LLM calls.
          // A late agent response must not recreate a deleted conversation.
          const rows = await tx.$queryRaw<{ id: string }[]>`
            SELECT id FROM "Chat"
            WHERE id = ${chatId} AND "userId" = ${userId}
            FOR KEY SHARE
          `
          if (!rows.length) throw new AppError('Chat not found', 404)
          return operation(tx)
        })
      }
    }
  })
}

export function loadChatMemory(userId: string, chatId: string) {
  return createChatMemory(userId, chatId).load({
    scope: { sessionId: chatId, userId }
  })
}

// Run after deleting the owner or chat, inside the same transaction.
export async function purgeChatMemory(
  tx: typeof delegates,
  userId: string,
  chatIds: string[],
  scope: 'chat' | 'account'
) {
  const sessions = await tx.agentMemorySession.findMany({
    where: {
      OR: [
        scope === 'account' ? { userId } : { userId, sessionId: { in: chatIds } },
        { userId: null, sessionId: { in: chatIds } }
      ]
    },
    select: { scopeKey: true }
  })

  // Anvia clear() intentionally retains idempotency keys even without a session.
  const keys = new Set(sessions.map(session => session.scopeKey))
  for (const sessionId of chatIds) {
    keys.add(createMemoryScopeKey({ scope: { userId, sessionId } }))
    keys.add(createMemoryScopeKey({ scope: { sessionId } }))
  }

  const where = { scopeKey: { in: [...keys] } }
  await tx.agentMemoryWrite.deleteMany({ where })
  // Messages and errors cascade from the memory session.
  await tx.agentMemorySession.deleteMany({ where })
}
