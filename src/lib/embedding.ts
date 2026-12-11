import { OpenAIClient } from '@anvia/openai'
import { env } from '@/config/env'
import { ragConfig } from '@/config/rag'

const sumopod = new OpenAIClient({
  apiKey: env.SUMOPOD_API_KEY,
  baseUrl: env.SUMOPOD_BASE_URL,
})

export const embeddingModel = sumopod.embeddingModel({
  modelId: ragConfig.embedding.model,
  dimensions: ragConfig.embedding.dimensions,
})