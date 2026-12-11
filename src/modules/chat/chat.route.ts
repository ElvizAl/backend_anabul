import { Hono } from 'hono'

import { chatService } from '@/modules/chat/chat.service'
import { idSchema } from '@/modules/user/user.schema'
import { authenticate } from '@/shared/middlewares/authenticate.middleware'
import { validate } from '@/shared/middlewares/validate.middleware'
import type { AuthEnv } from '@/shared/types/auth.type'
import { success } from '@/shared/utils/response'

export const chatRoute = new Hono<AuthEnv>()
  .delete(
    '/:id',
    authenticate,
    validate('param', idSchema),
    async (c) => {
      const { id } = c.req.valid('param')
      await chatService.delete(c.get('user').id, id)
      return c.json(success(null))
    }
  )
