import type Redis from 'ioredis'

import {
  chatStreamEventSchema,
  type ChatStreamEvent,
} from '@/ai/streaming/stream.types'
import { queueConfig } from '@/config/queue'
import { redis } from '@/lib/redis'

const chatJobStreamKey = (jobId: string) =>
  `${queueConfig.chat.keyPrefix}:chat:stream:${jobId}`

const parseFieldPairs = (fields: readonly string[]): Record<string, string> => {
  const map: Record<string, string> = {}

  for (let i = 0; i + 1 < fields.length; i += 2) {
    const key = fields[i]
    const value = fields[i + 1]
    if (key !== undefined && value !== undefined) {
      map[key] = value
    }
  }

  return map
}

export const publishJobStreamEvent = async (
  jobId: string,
  event: ChatStreamEvent,
): Promise<string> => {
  const validated = chatStreamEventSchema.parse(event)
  const key = chatJobStreamKey(jobId)

  const id = await redis.xadd(
    key,
    'MAXLEN',
    '~',
    String(queueConfig.chat.streamMaxLen),
    '*',
    'type',
    validated.type,
    'payload',
    JSON.stringify(validated),
  )

  await redis.expire(key, queueConfig.chat.streamTtlSeconds)

  if (!id) {
    throw new Error('Failed to publish chat stream event')
  }

  return id
}

export const hasJobStreamEnded = async (jobId: string): Promise<boolean> => {
  const entries = await redis.xrevrange(
    chatJobStreamKey(jobId),
    '+',
    '-',
    'COUNT',
    1,
  )

  const latest = entries[0]
  if (!latest) return false

  const fields = parseFieldPairs(latest[1])
  return fields.type === 'run_end'
}

export const readJobStreamEvents = async (
  client: Redis,
  jobId: string,
  afterId: string,
  blockMs?: number,
): Promise<Array<{ id: string; event: ChatStreamEvent }>> => {
  const key = chatJobStreamKey(jobId)

  const response =
    blockMs !== undefined
      ? await client.xread('COUNT', 100, 'BLOCK', blockMs, 'STREAMS', key, afterId)
      : await client.xread('COUNT', 100, 'STREAMS', key, afterId)

  if (!response) {
    return []
  }

  const events: Array<{ id: string; event: ChatStreamEvent }> = []

  for (const [, streamEntries] of response) {
    for (const [id, rawFields] of streamEntries) {
      const fields = parseFieldPairs(rawFields)
      if (!fields.payload) continue

      try {
        const parsed = chatStreamEventSchema.safeParse(JSON.parse(fields.payload))
        if (parsed.success) {
          events.push({ id, event: parsed.data })
        }
      } catch {
        // Ignore malformed stream entries.
      }
    }
  }

  return events
}
