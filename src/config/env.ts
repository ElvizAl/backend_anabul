import { z } from 'zod'

const envSchema = z.object({
  PORT: z.coerce.number()
    .int()
    .min(1)
    .max(65535)
    .default(3000),

  NODE_ENV: z.enum([
    'development',
    'production',
    'test'
  ]).default('development'),

  DATABASE_URL: z.url(),

  JWT_SECRET: z.string().regex(/^[a-f0-9]{64}$/),

  JWT_EXPIRES_IN: z.coerce.number()
    .int()
    .positive()
    .default(900),

  REFRESH_TOKEN_EXPIRES_IN: z.coerce.number()
    .int()
    .positive()
    .default(604800),
  
  QDRANT_URL: z.url(),

  SUMOPOD_API_KEY: z.string().min(1),

  SUMOPOD_BASE_URL: z.url(),

  LLM_BASE_URL: z.url(),

  LLM_API_KEY: z.string().min(1),

  LLM_MODEL: z.string().min(1),

  JUDGE_BASE_URL: z.url(),

  JUDGE_API_KEY: z.string().min(1),

  REDIS_URL: z.url({ protocol: /^rediss?$/ }).default('redis://localhost:6379'),

  CHAT_WORKER_CONCURRENCY: z.coerce.number()
    .int()
    .min(1)
    .max(50)
    .default(5),
})

export const env = envSchema.parse(Bun.env)