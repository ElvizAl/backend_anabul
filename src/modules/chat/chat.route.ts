import { Hono } from 'hono'

import { chatJobService } from '@/ai/queue/chat-job.service'
import {
  answerInteractionSchema,
  chatInteractionParamsSchema,
  chatJobParamsSchema,
  chatJobStreamQuerySchema,
  chatQuerySchema,
  createChatSchema,
  sendMessageSchema,
  updateChatSchema
} from '@/modules/chat/chat.schema'
import { chatService } from '@/modules/chat/chat.service'
import { idSchema } from '@/modules/user/user.schema'
import { authenticate } from '@/shared/middlewares/authenticate.middleware'
import { validate } from '@/shared/middlewares/validate.middleware'
import type { AuthEnv } from '@/shared/types/auth.type'
import { success } from '@/shared/utils/response'
import { createChatSSE, createJobSSE } from '@/shared/utils/sse'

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
      const queued = await chatJobService.enqueueMessage(c.get('user').id, id, message)

      if (queued.mode === 'IMMEDIATE') {
        return c.json(
          success({
            chatId: queued.chatId,
            kind: queued.kind,
            status: queued.status,
            result: queued.result,
          }),
          200
        )
      }

      return c.json(
        success({
          jobId: queued.jobId,
          chatId: queued.chatId,
          kind: queued.kind,
          status: queued.status,
        }),
        202
      )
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
      const queued = await chatJobService.enqueueMessage(userId, id, message)

      if (queued.mode === 'IMMEDIATE') {
        return createChatSSE(c, async () => queued.result)
      }

      return createJobSSE(c, { jobId: queued.jobId })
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
      const queued = await chatJobService.enqueueInteraction(
        c.get('user').id,
        id,
        interactionId,
        c.req.valid('json')
      )

      if (queued.mode === 'IMMEDIATE') {
        return c.json(
          success({
            chatId: queued.chatId,
            kind: queued.kind,
            interactionId: queued.interactionId,
            status: queued.status,
            result: queued.result,
          }),
          200
        )
      }

      return c.json(
        success({
          jobId: queued.jobId,
          chatId: queued.chatId,
          kind: queued.kind,
          interactionId: queued.interactionId,
          status: queued.status,
        }),
        202
      )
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
      const queued = await chatJobService.enqueueInteraction(
        userId,
        id,
        interactionId,
        input
      )

      if (queued.mode === 'IMMEDIATE') {
        return createChatSSE(c, async () => queued.result)
      }

      return createJobSSE(c, { jobId: queued.jobId })
    }
  )

  .get('/:id/jobs/:jobId', validate('param', chatJobParamsSchema), async (c) => {
    const { id, jobId } = c.req.valid('param')
    const jobStatus = await chatJobService.getJobStatus(c.get('user').id, id, jobId)
    return c.json(success(jobStatus))
  })

  .get(
    '/:id/jobs/:jobId/stream',
    validate('param', chatJobParamsSchema),
    validate('query', chatJobStreamQuerySchema),
    async (c) => {
      const { id, jobId } = c.req.valid('param')
      await chatJobService.assertJobAccess(c.get('user').id, id, jobId)
      const afterId = c.req.header('last-event-id') ?? c.req.valid('query').after
      return createJobSSE(c, { jobId, afterId })
    }
  )
