import { Hono } from 'hono'

import { authenticate } from '@/shared/middlewares/authenticate.middleware'
import { authorize } from '@/shared/middlewares/authorize.middleware'
import { validate } from '@/shared/middlewares/validate.middleware'

import { success } from '@/shared/utils/response'

import type { AuthEnv } from '@/shared/types/auth.type'

import { userService } from '@/modules/user/user.service'

import {
  idSchema,
  updateUserSchema,
  paginationSchema
} from '@/modules/user/user.schema'

export const userRoute = new Hono<AuthEnv>()

  .use('*', authenticate, authorize('ADMIN'))

  .get(
    '/',
    validate('query', paginationSchema),

    async (c) => {
      const query = c.req.valid('query')
      const users = await userService.findAll(query)

      return c.json(success(users))
    }
  )

  .get(
    '/:id',
    validate('param', idSchema),

    async (c) => {
      const { id } = c.req.valid('param')
      const user = await userService.findById(id)

      return c.json(success(user))
    }
  )

  .patch(
    '/:id',
    validate('param', idSchema),
    validate('json', updateUserSchema),

    async (c) => {
      const { id } = c.req.valid('param')
      const input = c.req.valid('json')

      const user = await userService.update(id, input)

      return c.json(success(user))
    }
  )

  .delete(
    '/:id',
    validate('param', idSchema),

    async (c) => {
      const { id } = c.req.valid('param')

      await userService.delete(id)

      return c.json(success(null))
    }
  )