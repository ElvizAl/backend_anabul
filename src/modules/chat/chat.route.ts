import { Hono } from 'hono'

import {
  answerInteractionSchema,
  chatInteractionParamsSchema,
  chatQuerySchema,
  createChatSchema,
  sendMessageSchema,
  updateChatSchema
} from '@/modules/chat/chat.schema'
import {
  assertAgentDevelopment,
  chatService
} from '@/modules/chat/chat.service'
import { idSchema } from '@/modules/user/user.schema'
import { authenticate } from '@/shared/middlewares/authenticate.middleware'
import { validate } from '@/shared/middlewares/validate.middleware'
import type { AuthEnv } from '@/shared/types/auth.type'
import { success } from '@/shared/utils/response'
import { createChatSSE } from '@/shared/utils/sse'

export const chatRoute = new Hono<AuthEnv>()
  .use('*', authenticate)

  .post('/', validate('json', createChatSchema), async (c) => {
    const chat = await chatService.create(c.get('user').id, c.req.valid('json'))
    return c.json(success(chat), 201)
  })

  .get('/', validate('query', chatQuerySchema), async (c) => {
    const chats = await chatService.findAll(c.get('user').id, c.req.valid('query'))
    return c.json(success(chats))
  })

  .get('/:id', validate('param', idSchema), async (c) => {
    const { id } = c.req.valid('param')
    const chat = await chatService.findById(c.get('user').id, id)
    return c.json(success(chat))
  })

  .patch(
    '/:id',
    validate('param', idSchema),
    validate('json', updateChatSchema),
    async (c) => {
      const { id } = c.req.valid('param')
      const chat = await chatService.update(c.get('user').id, id, c.req.valid('json'))
      return c.json(success(chat))
    }
  )

  .delete('/:id', validate('param', idSchema), async (c) => {
    const { id } = c.req.valid('param')
    await chatService.delete(c.get('user').id, id)
    return c.json(success(null))
  })

  .get('/:id/messages', validate('param', idSchema), async (c) => {
    const { id } = c.req.valid('param')
    const history = await chatService.getHistory(c.get('user').id, id)
    return c.json(success(history))
  })

  .post(
    '/:id/messages',
    validate('param', idSchema),
    validate('json', sendMessageSchema),
    async (c) => {
      const { id } = c.req.valid('param')
      const { message } = c.req.valid('json')
      const outcome = await chatService.sendMessage(c.get('user').id, id, message)
      return c.json(success(outcome))
    }
  )

  .post(
    '/:id/messages/stream',
    validate('param', idSchema),
    validate('json', sendMessageSchema),
    async (c) => {
      const userId = c.get('user').id
      const { id } = c.req.valid('param')
      const { message } = c.req.valid('json')
      assertAgentDevelopment()
      await chatService.findById(userId, id)
      return createChatSSE(c, options =>
        chatService.sendMessage(userId, id, message, options)
      )
    }
  )

  .get('/:id/interactions/pending', validate('param', idSchema), async (c) => {
    const { id } = c.req.valid('param')
    const pending = await chatService.getPendingInteraction(c.get('user').id, id)
    return c.json(success(pending))
  })

  .post(
    '/:id/interactions/:interactionId',
    validate('param', chatInteractionParamsSchema),
    validate('json', answerInteractionSchema),
    async (c) => {
      const { id, interactionId } = c.req.valid('param')
      const outcome = await chatService.answerInteraction(
        c.get('user').id,
        id,
        interactionId,
        c.req.valid('json')
      )
      return c.json(success(outcome))
    }
  )

  .post(
    '/:id/interactions/:interactionId/stream',
    validate('param', chatInteractionParamsSchema),
    validate('json', answerInteractionSchema),
    async (c) => {
      const userId = c.get('user').id
      const { id, interactionId } = c.req.valid('param')
      const input = c.req.valid('json')
      assertAgentDevelopment()
      await chatService.findById(userId, id)
      return createChatSSE(c, options =>
        chatService.answerInteraction(userId, id, interactionId, input, options)
      )
    }
  )
