import { OpenAIClient } from '@anvia/openai';

import { env } from '@/config/env';

const provider = new OpenAIClient({
  apiKey: env.LLM_API_KEY,

  baseUrl: env.LLM_BASE_URL,
});

export const llm = provider.completionModel({
  modelId: env.LLM_MODEL,

  api: 'chat',
});