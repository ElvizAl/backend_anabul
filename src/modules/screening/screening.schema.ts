import { z } from 'zod'
import { ScreeningStatus } from '@/generated/prisma/enums'

export const screeningChatParamsSchema = z.object({
  chatId: z.uuid()
})

export const screeningQuerySchema = z.object({
  catId: z.uuid().optional(),
  status: z.enum(ScreeningStatus).optional(),
  page: z.coerce.number().int().min(1).max(100000).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20)
})

export type ScreeningQuery = z.infer<typeof screeningQuerySchema>
