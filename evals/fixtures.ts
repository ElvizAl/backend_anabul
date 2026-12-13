import { prisma } from '@/lib/prisma'
import { chatService } from '@/modules/chat/chat.service'
import { userService } from '@/modules/user/user.service'

export function assertEvalDatabase() {
  const url = process.env.EVAL_DATABASE_URL
  if (!url || process.env.NODE_ENV !== 'test' || url !== process.env.DATABASE_URL) {
    throw new Error('Configure a dedicated evaluation database')
  }
  // Extra guard, not a replacement for dedicated credentials.
  if (!new URL(url).pathname.endsWith('_eval')) {
    throw new Error('Evaluation database name must end in _eval')
  }
}

export async function withEvalFixture<T>(
  operation: (fixture: { userId: string; chatId: string }) => Promise<T>,
): Promise<T> {
  assertEvalDatabase()

  const user = await prisma.user.create({
    data: {
      name: 'Synthetic Evaluation',
      email: `${crypto.randomUUID()}@example.invalid`,
      passwordHash: await Bun.password.hash(crypto.randomUUID()),
    },
  })

  let chatId: string | undefined
  let operationFailed = false

  try {
    const chat = await chatService.create(user.id, {
      title: 'Synthetic evaluation',
    })
    chatId = chat.id
    return await operation({ userId: user.id, chatId })
  } catch (error) {
    operationFailed = true
    throw error
  } finally {
    const cleanupErrors: unknown[] = []

    if (chatId) {
      try {
        // Use existing chat deletion so lock and Anvia memory purge are enforced.
        await chatService.delete(user.id, chatId)
      } catch (error) {
        cleanupErrors.push(error)
      }
    }

    try {
      await userService.delete(user.id)
    } catch (error) {
      cleanupErrors.push(error)
    }

    if (cleanupErrors.length > 0 && !operationFailed) {
      throw new AggregateError(
        cleanupErrors,
        'Evaluation fixture cleanup failed',
      )
    }
  }
}
