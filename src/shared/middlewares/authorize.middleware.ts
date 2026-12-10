import type { Role } from '@/generated/prisma/enums'
import type { AuthEnv } from '@/shared/types/auth.type'

import { AppError } from '@/shared/errors/app.error'
import { defineMiddleware } from 'hono/handler'

export const authorize = (...roles: Role[]) => {
  return defineMiddleware<AuthEnv>(
    async (c, next) => {
      const user = c.get('user')

      if (!user) {
        throw new AppError('Unauthorized', 401)
      }

      if (!roles.includes(user.role)) {
        throw new AppError('Forbidden', 403)
      }

      await next()
    }
  )
}