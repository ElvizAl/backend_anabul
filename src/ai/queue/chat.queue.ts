import { Queue } from 'bullmq'
import type Redis from 'ioredis'

import type { StreamStatus } from '@/ai/streaming/stream.types'
import { queueConfig } from '@/config/queue'
import { getActiveChatJob, releaseActiveChatJob } from '@/lib/chat-lock'
import { closeRedisClient, createRedisConnection } from '@/lib/redis'
import type { AnswerInteractionInput } from '@/modules/chat/chat.schema'
import { AppError } from '@/shared/errors/app.error'

export type ChatMessageJobData = {
  kind: 'MESSAGE'
  userId: string
  chatId: string
  message: string
}

export type ChatInteractionJobData = {
  kind: 'INTERACTION'
  userId: string
  chatId: string
  interactionId: string
  input: AnswerInteractionInput
}

export type ChatJobData = ChatMessageJobData | ChatInteractionJobData

export type ChatJobProgress = {
  stage: string
  message: string
  tool?: string
  updatedAt: string
}

export type ChatJobResult = {
  status: StreamStatus
  outcome: unknown
}

const ACTIVE_JOB_STATES = new Set([
  'waiting',
  'active',
  'delayed',
  'prioritized',
  'waiting-children',
])

let queueConnection: Redis | null = null
let chatQueueInstance: Queue<ChatJobData, ChatJobResult> | null = null

export const getChatQueue = (): Queue<ChatJobData, ChatJobResult> => {
  if (chatQueueInstance) {
    return chatQueueInstance
  }

  queueConnection = createRedisConnection({ blocking: false })
  chatQueueInstance = new Queue<ChatJobData, ChatJobResult>(
    queueConfig.chat.queueName,
    {
      connection: queueConnection,
      prefix: queueConfig.chat.keyPrefix,
      defaultJobOptions: {
        attempts: 1,
        removeOnComplete: {
          age: queueConfig.chat.completedJobRetentionSeconds,
          count: queueConfig.chat.completedJobRetentionCount,
        },
        removeOnFail: {
          age: queueConfig.chat.failedJobRetentionSeconds,
          count: queueConfig.chat.failedJobRetentionCount,
        },
      },
    },
  )

  chatQueueInstance.on('error', error => {
    console.error('[Chat Queue Error]', {
      name: error instanceof Error ? error.name : 'UnknownError',
      message: error instanceof Error ? error.message : 'Unknown error',
    })
  })

  return chatQueueInstance
}

export const closeChatQueue = async () => {
  const queue = chatQueueInstance
  const connection = queueConnection
  chatQueueInstance = null
  queueConnection = null

  if (queue) {
    await queue.close()
  }

  if (connection) {
    await closeRedisClient(connection)
  }
}

export const assertNoActiveChatJob = async (chatId: string): Promise<void> => {
  const record = await getActiveChatJob(chatId)
  if (!record) return

  const job = await getChatQueue().getJob(record.jobId)
  if (job) {
    const state = await job.getState()
    if (ACTIVE_JOB_STATES.has(state)) {
      throw new AppError('Agent is already running', 409)
    }
  } else if (
    Date.now() - record.createdAt <
    queueConfig.chat.activeJobEnqueueGraceMs
  ) {
    throw new AppError('Agent is already running', 409)
  }

  await releaseActiveChatJob(chatId, record.jobId).catch(() => undefined)
}
