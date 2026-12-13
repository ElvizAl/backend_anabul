import { z } from 'zod'

import { agentResponseSchema } from '@/ai/schemas/response.schema'

export const publicQuestionChoiceSchema = z.strictObject({
  label: z.string().min(1),
  value: z.string().min(1),
})

export const publicQuestionSchema = z.strictObject({
  id: z.string().min(1),
  text: z.string().min(1),
  choices: z.array(publicQuestionChoiceSchema).min(1).optional(),
  allowCustom: z.boolean().optional(),
})

export const publicReferenceSourceSchema = z.strictObject({
  name: z.string().min(1),
  url: z.url({ protocol: /^https?$/ }),
})

export const publicReferenceSchema = z.strictObject({
  diseaseId: z.number().int().positive(),
  diseaseName: z.string().min(1),
  knowledgeVersion: z.number().int().positive(),
  sources: z.array(publicReferenceSourceSchema),
})

export const publicResultDataSchema = agentResponseSchema.extend({
  references: z.array(publicReferenceSchema).default([]),
  validatedForClinicalUse: z.literal(false).default(false),
  persisted: z.boolean().optional(),
  signals: z.array(z.string().min(1)).optional(),
  source: z.enum(['EMERGENCY_RULE', 'AGENT_ESCALATION']).optional(),
})

export const streamStatusSchema = z.enum([
  'COMPLETED',
  'WAITING_FOR_USER',
  'EMERGENCY',
  'BLOCKED',
  'CANCELLED',
  'FAILED',
])

export const chatStreamEventSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('run_start'),
  }),
  z.strictObject({
    type: z.literal('status'),
    message: z.string().min(1),
  }),
  z.strictObject({
    type: z.literal('tool_start'),
    tool: z.string().min(1),
    message: z.string().min(1),
  }),
  z.strictObject({
    type: z.literal('tool_end'),
    tool: z.string().min(1),
    message: z.string().min(1),
  }),
  z.strictObject({
    type: z.literal('guardrail'),
    message: z.string().min(1),
  }),
  z.strictObject({
    type: z.literal('interaction'),
    interactionId: z.string().min(1),
    questions: z.array(publicQuestionSchema).min(1).max(4),
    expiresAt: z.string().min(1),
  }),
  z.strictObject({
    type: z.literal('result'),
    data: publicResultDataSchema,
  }),
  z.strictObject({
    type: z.literal('error'),
    code: z.string().min(1),
    message: z.string().min(1),
  }),
  z.strictObject({
    type: z.literal('run_end'),
    status: streamStatusSchema,
  }),
])

export type PublicQuestion = z.infer<typeof publicQuestionSchema>
export type PublicReference = z.infer<typeof publicReferenceSchema>
export type PublicResultData = z.infer<typeof publicResultDataSchema>
export type StreamStatus = z.infer<typeof streamStatusSchema>
export type ChatStreamEvent = z.infer<typeof chatStreamEventSchema>

export type StreamEmitter = (event: ChatStreamEvent) => Promise<void>

export type RunOptions = {
  signal?: AbortSignal
  emit?: StreamEmitter
}
