import { OpenAIClient } from '@anvia/openai'
import { z } from 'zod'

import { env } from '@/config/env'

/**
 * Resolves the separate judge model lazily so normal server startup does not
 * require JUDGE_MODEL unless evaluation is explicitly executed.
 */
export function createJudgeModel() {
  const modelId = z
    .string()
    .trim()
    .min(1, 'JUDGE_MODEL is required for evaluation')
    .parse(process.env.JUDGE_MODEL)

  if (modelId === env.LLM_MODEL) {
    throw new Error('Use a separate judge model')
  }

  const rawBaseUrl = process.env.JUDGE_BASE_URL?.trim()
  const baseUrl = rawBaseUrl ? z.url().parse(rawBaseUrl) : env.LLM_BASE_URL

  const rawApiKey = process.env.JUDGE_API_KEY?.trim()
  const apiKey = rawApiKey
    ? z.string().min(1).parse(rawApiKey)
    : env.LLM_API_KEY

  return new OpenAIClient({
    apiKey,
    baseUrl,
  }).completionModel({
    modelId,
    api: 'chat',
  })
}
