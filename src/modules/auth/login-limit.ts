import { createHmac } from 'node:crypto'

import { env } from '@/config/env'
import type { prisma } from '@/lib/prisma'
import { AppError } from '@/shared/errors/app.error'

// Use the same limits for unknown emails without retaining their plaintext.
export function loginKey(email: string) {
  return createHmac('sha256', env.JWT_SECRET)
    .update('login-limit:')
    .update(email)
    .digest('hex')
}

export async function checkLoginLimit(
  db: Pick<typeof prisma, 'loginAttempt'>,
  accountKey: string
) {
  const attempts = await db.loginAttempt.findMany({
    where: {
      accountKey,
      createdAt: { gte: new Date(Date.now() - 15 * 60_000) }
    },
    orderBy: { id: 'desc' },
    take: 9,
    select: { success: true, createdAt: true }
  })

  const lastSuccess = attempts.findIndex(attempt => attempt.success)
  const failures = lastSuccess === -1 ? attempts.length : lastSuccess
  if (failures < 5) return

  const delaySeconds = Math.min(30 * 2 ** (failures - 5), 300)
  const retryAt = attempts[0].createdAt.getTime() + delaySeconds * 1000
  const retryAfter = Math.ceil((retryAt - Date.now()) / 1000)

  if (retryAfter > 0) {
    throw new AppError('Too many login attempts', 429, { retryAfter })
  }
}
