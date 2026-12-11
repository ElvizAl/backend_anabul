import { prisma } from '@/lib/prisma'

const hour = 60 * 60 * 1000

export async function cleanupSessions() {
  const now = new Date()
  // Expired sessions cascade to refresh tokens. Keep login history separately.
  await prisma.session.deleteMany({
    where: { expiresAt: { lte: now } }
  })
  await prisma.loginAttempt.deleteMany({
    where: {
      OR: [
        { createdAt: { lt: new Date(now.getTime() - 90 * 24 * hour) } },
        { userId: null, createdAt: { lt: new Date(now.getTime() - hour) } }
      ]
    }
  })
}

export function scheduleSessionCleanup() {
  setTimeout(async () => {
    try {
      await cleanupSessions()
    } catch (error) {
      console.error('Session cleanup failed', error)
    } finally {
      scheduleSessionCleanup()
    }
  }, hour).unref()
}
