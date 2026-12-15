import { queueConfig } from '@/config/queue'
import { redis } from '@/lib/redis'
import { AppError } from '@/shared/errors/app.error'

const chatLockKey = (chatId: string) =>
  `${queueConfig.chat.keyPrefix}:chat:lock:${chatId}`

const chatActiveJobKey = (chatId: string) =>
  `${queueConfig.chat.keyPrefix}:chat:active-job:${chatId}`

const RELEASE_IF_MATCH_SCRIPT = `
if redis.call("GET", KEYS[1]) == ARGV[1] then
  return redis.call("DEL", KEYS[1])
else
  return 0
end
`

const RENEW_IF_MATCH_SCRIPT = `
if redis.call("GET", KEYS[1]) == ARGV[1] then
  return redis.call("PEXPIRE", KEYS[1], ARGV[2])
else
  return 0
end
`

const RELEASE_ACTIVE_JOB_SCRIPT = `
local v = redis.call("GET", KEYS[1])
if v and string.sub(v, 1, string.len(ARGV[1]) + 1) == ARGV[1] .. "|" then
  return redis.call("DEL", KEYS[1])
else
  return 0
end
`

export type ActiveChatJobRecord = {
  jobId: string
  createdAt: number
}

export const parseActiveChatJobRecord = (
  raw: string | null,
): ActiveChatJobRecord | null => {
  if (!raw) return null

  const separatorIndex = raw.lastIndexOf('|')
  if (separatorIndex <= 0) return null

  const jobId = raw.slice(0, separatorIndex).trim()
  const createdAt = Number(raw.slice(separatorIndex + 1))

  if (!jobId || !Number.isFinite(createdAt)) {
    return null
  }

  return { jobId, createdAt }
}

export const getActiveChatJob = async (
  chatId: string,
): Promise<ActiveChatJobRecord | null> => {
  const raw = await redis.get(chatActiveJobKey(chatId))
  return parseActiveChatJobRecord(raw)
}

export const setActiveChatJob = async (chatId: string, jobId: string) => {
  const payload = `${jobId}|${Date.now()}`
  await redis.set(
    chatActiveJobKey(chatId),
    payload,
    'PX',
    queueConfig.chat.activeJobTtlMs,
  )
}

export const releaseActiveChatJob = async (chatId: string, jobId: string) => {
  await redis.eval(
    RELEASE_ACTIVE_JOB_SCRIPT,
    1,
    chatActiveJobKey(chatId),
    jobId,
  )
}

export const withChatLock = async <T>(
  chatId: string,
  operation: () => Promise<T>,
): Promise<T> => {
  const key = chatLockKey(chatId)
  const token = crypto.randomUUID()

  let acquired: string | null
  try {
    acquired = await redis.set(
      key,
      token,
      'PX',
      queueConfig.chat.lockTtlMs,
      'NX',
    )
  } catch (error) {
    if (error instanceof AppError) {
      throw error
    }
    throw new AppError('Chat lock service unavailable', 503)
  }

  if (acquired !== 'OK') {
    throw new AppError('Agent is already running', 409)
  }

  const renewTimer = setInterval(() => {
    void redis
      .eval(
        RENEW_IF_MATCH_SCRIPT,
        1,
        key,
        token,
        String(queueConfig.chat.lockTtlMs),
      )
      .catch(error => {
        console.warn('[Chat Lock Renew Failed]', {
          chatId,
          name: error instanceof Error ? error.name : 'UnknownError',
        })
      })
  }, queueConfig.chat.lockRenewIntervalMs)

  renewTimer.unref?.()

  try {
    return await operation()
  } finally {
    clearInterval(renewTimer)
    await redis
      .eval(RELEASE_IF_MATCH_SCRIPT, 1, key, token)
      .catch(error => {
        console.warn('[Chat Lock Release Failed]', {
          chatId,
          name: error instanceof Error ? error.name : 'UnknownError',
        })
      })
  }
}

export const isChatLocked = async (chatId: string): Promise<boolean> => {
  try {
    const count = await redis.exists(
      chatLockKey(chatId),
      chatActiveJobKey(chatId),
    )
    return count > 0
  } catch {
    return true
  }
}
