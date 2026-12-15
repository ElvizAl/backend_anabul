import Redis from 'ioredis'

import { env } from '@/config/env'

const attachSafeErrorListener = (client: Redis) => {
  client.on('error', error => {
    console.error('[Redis Error]', {
      name: error instanceof Error ? error.name : 'UnknownError',
      message: error instanceof Error ? error.message : 'Unknown error',
    })
  })
}

export const createRedisConnection = (
  options: { blocking?: boolean } = {},
) => {
  const client = new Redis(env.REDIS_URL, {
    maxRetriesPerRequest: options.blocking ? null : 3,
    enableReadyCheck: false,
    lazyConnect: true,
    connectTimeout: 5_000,
  })

  attachSafeErrorListener(client)
  return client
}

export const createBlockingRedisConnection = () =>
  createRedisConnection({ blocking: true })

export const redis = createRedisConnection({ blocking: false })

export const closeRedisClient = async (client: Redis) => {
  if (client.status === 'wait' || client.status === 'end') {
    return
  }

  try {
    await client.quit()
  } catch {
    client.disconnect()
  }
}

export const closeRedis = () => closeRedisClient(redis)
