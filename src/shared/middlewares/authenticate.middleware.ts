import { prisma } from '@/lib/prisma'
import { jwt } from '@/shared/utils/jwt'
import { AppError } from '@/shared/errors/app.error'

import type { AuthEnv } from '@/shared/types/auth.type'
import { defineMiddleware } from 'hono/handler'

export const authenticate = defineMiddleware<AuthEnv>(
  async (c, next) => {
    const authorization = c.req.header('Authorization')

    const accessToken = authorization?.match(
      /^Bearer\s+(\S+)$/i
    )?.[1]

    if (!accessToken) {
      c.header('WWW-Authenticate', 'Bearer')

      throw new AppError('Unauthorized', 401)
    }

    const payload = await jwt.verify(accessToken)

    const session = await prisma.session.findFirst({
      where: {
        id: payload.sid,
        userId: payload.sub,
        revokedAt: null,
        expiresAt: {
          gt: new Date()
        }
      },
      select: {
        id: true,
        user: {
          select: {
            id: true,
            role: true
          }
        }
      }
    })

    if (!session) {
      throw new AppError(
        'Session expired or revoked',
        401
      )
    }

    c.set('user', {
      id: session.user.id,
      role: session.user.role,
      sessionId: session.id
    })

    await next()
  }
)