import { z } from 'zod'

export const chatInteractionParamsSchema = z.object({
  id: z.uuid(),
  interactionId: z.string().min(1).max(256)
})

export const chatJobParamsSchema = z.object({
  id: z.uuid(),
  jobId: z.string().trim().min(1).max(128)
})

export const chatJobStreamQuerySchema = z.object({
  after: z.string().regex(/^\d+-\d+$/).optional()
})

export const createChatSchema = z.strictObject({
  catId: z.uuid().optional(),
  title: z.string().trim().min(1).max(100).optional()
})

export const updateChatSchema = z.strictObject({
  title: z.string().trim().min(1).max(100)
})

export const chatQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20)
})

export const sendMessageSchema = z.strictObject({
  message: z.string().trim().min(1).max(4000)
})

export const answerInteractionSchema = z.strictObject({
  type: z.literal('tool-question'),
  answers: z
    .array(
      z.strictObject({
        questionId: z.string().min(1).max(256),
        value: z.string().trim().min(1).max(2000)
      })
    )
    .min(1)
    .max(4)
})

export type CreateChatInput = z.infer<typeof createChatSchema>
export type UpdateChatInput = z.infer<typeof updateChatSchema>
export type ChatQuery = z.infer<typeof chatQuerySchema>
export type SendMessageInput = z.infer<typeof sendMessageSchema>
export type AnswerInteractionInput = z.infer<typeof answerInteractionSchema>
