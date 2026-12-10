import { sign, verify } from 'hono/jwt'
import { z } from 'zod'

import { env } from '@/config/env'
import { AppError } from '@/shared/errors/app.error'

const payloadSchema = z.object({
  sub: z.uuid(),
  sid: z.uuid(),
  iat: z.number().int(),
  exp: z.number().int(),
  iss: z.literal('my-api'),
  aud: z.literal('my-api-client')
})

export const jwt = {
  async sign(userId: string, sessionId: string) {
    const now = Math.floor(Date.now() / 1000)

    return sign(
      {
        sub: userId,
        sid: sessionId,
        iat: now,
        exp: now + env.JWT_EXPIRES_IN,
        iss: 'my-api',
        aud: 'my-api-client'
      },
      env.JWT_SECRET,
      'HS256'
    )
  },

  async verify(token: string) {
    try {
      const payload = await verify(
        token,
        env.JWT_SECRET,
        'HS256'
      )

      return payloadSchema.parse(payload)
    } catch {
      throw new AppError(
        'Invalid or expired access token',
        401
      )
    }
  }
}