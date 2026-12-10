import { rateLimiter } from 'hono-rate-limiter'
import { getConnInfo } from '@hono/bun'

import { AppError } from '@/shared/errors/app.error'
import { failure } from '@/shared/utils/response'

type RateLimitOptions = {
  limit: number
  windowMs: number
}

export const rateLimit = ({
  limit,
  windowMs
}: RateLimitOptions) => {
  return rateLimiter({
    limit,
    windowMs,

    standardHeaders: 'draft-6',

    keyGenerator: (c) => {
      const ip = getConnInfo(c).remote.address

      if (!ip) {
        throw new AppError(
          'Unable to identify client',
          503
        )
      }

      return ip
    },

    handler: (c) => {
      return c.json(
        failure('Too many requests'),
        429
      )
    }
  })
}