import { Hono } from 'hono'

import {
  screeningChatParamsSchema,
  screeningQuerySchema
} from '@/modules/screening/screening.schema'
import { screeningService } from '@/modules/screening/screening.service'
import { idSchema } from '@/modules/user/user.schema'
import { authenticate } from '@/shared/middlewares/authenticate.middleware'
import { validate } from '@/shared/middlewares/validate.middleware'
import type { AuthEnv } from '@/shared/types/auth.type'
import { success } from '@/shared/utils/response'

export const screeningRoute = new Hono<AuthEnv>()
  .use('*', authenticate)

  .get('/', validate('query', screeningQuerySchema), async (c) => {
    const screenings = await screeningService.findAll(
      c.get('user').id,
      c.req.valid('query')
    )
    return c.json(success(screenings))
  })

  .get('/chat/:chatId', validate('param', screeningChatParamsSchema), async (c) => {
    const { chatId } = c.req.valid('param')
    const screening = await screeningService.findByChat(c.get('user').id, chatId)
    return c.json(success(screening))
  })

  .get('/:id', validate('param', idSchema), async (c) => {
    const { id } = c.req.valid('param')
    const screening = await screeningService.findById(c.get('user').id, id)
    return c.json(success(screening))
  })
