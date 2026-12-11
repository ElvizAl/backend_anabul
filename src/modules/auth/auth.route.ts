import { Hono } from 'hono'
import { getConnInfo } from '@hono/bun'
import { idSchema, paginationSchema } from '@/modules/user/user.schema'

import { validate } from '@/shared/middlewares/validate.middleware'
import { authenticate } from '@/shared/middlewares/authenticate.middleware'
import { rateLimit } from '@/shared/middlewares/rate-limit.middleware'

import { success } from '@/shared/utils/response'

import type { AuthEnv } from '@/shared/types/auth.type'

import { authService } from '@/modules/auth/auth.service'

import {
  registerSchema,
  loginSchema,
  refreshSchema
} from '@/modules/auth/auth.schema'

export const authRoute = new Hono<AuthEnv>()

  .use('*', async (c, next) => {
    c.header('Cache-Control', 'no-store')
    await next()
  })

  // REGISTER
  .post(
    '/register',

    rateLimit({
      limit: 5,
      windowMs: 15 * 60_000
    }),

    validate('json', registerSchema),

    async (c) => {
      const input = c.req.valid('json')
      const user = await authService.register(input)

      return c.json(success(user), 201)
    }
  )

  // LOGIN
  .post(
    '/login',

    rateLimit({
      limit: 5,
      windowMs: 60_000
    }),

    validate('json', loginSchema),

    async (c) => {
      const input = c.req.valid('json')
      const tokens = await authService.login(input, {
        ipAddress: getConnInfo(c).remote.address,
        userAgent: c.req.header('User-Agent')?.slice(0, 512)
      })

      return c.json(success(tokens))
    }
  )

  // REFRESH
  .post(
    '/refresh',

    rateLimit({
      limit: 20,
      windowMs: 60_000
    }),

    validate('json', refreshSchema),

    async (c) => {
      const input = c.req.valid('json')
      const tokens = await authService.refresh(input)

      return c.json(success(tokens))
    }
  )

  // LOGOUT
  .post(
    '/logout',
    validate('json', refreshSchema),

    async (c) => {
      const input = c.req.valid('json')

      await authService.logout(input)

      return c.json(success(null))
    }
  )

  // LOGOUT ALL
  .post(
    '/logout-all',
    authenticate,

    async (c) => {
      const { id } = c.get('user')

      await authService.logoutAll(id)

      return c.json(success(null))
    }
  )

  // ACTIVE SESSIONS
  .get(
    '/sessions',
    authenticate,

    async (c) => {
      const { id, sessionId } = c.get('user')
      const sessions = await authService.sessions(id)

      return c.json(success(
        sessions.map((session) => ({
          ...session,
          current: session.id === sessionId
        }))
      ))
    }
  )

  .delete(
    '/sessions/:id',
    authenticate,
    validate('param', idSchema),
    async (c) => {
      const { id } = c.req.valid('param')
      await authService.revokeSession(c.get('user').id, id)
      return c.json(success(null))
    }
  )

  .get(
    '/login-history',
    authenticate,
    validate('query', paginationSchema),
    async (c) => {
      const history = await authService.loginHistory(
        c.get('user').id,
        c.req.valid('query')
      )
      return c.json(success(history))
    }
  )

  // CURRENT USER
  .get(
    '/me',
    authenticate,

    async (c) => {
      const { id } = c.get('user')
      const user = await authService.me(id)

      return c.json(success(user))
    }
  )
